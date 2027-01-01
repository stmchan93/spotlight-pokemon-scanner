import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { InfoCircle, NavArrowDown } from 'iconoir-react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import type { GradingCheckResult, GradingSheet } from '@spotlight/api-client';
import { Text, borderWidths, spacing, useSpotlightTheme } from '@spotlight/design-system';

// The app's one-pick option sheet (Events' Location / Date dropdowns), reused as is.
import { EventFilterSheet } from '@/features/events/components/event-filter-sheet';
import {
  PACKAGE_SIZES,
  dollars,
  movedServiceNote,
  packageLabel,
  rawDollars,
  sheetResult,
  serviceDetail,
  sheetServices,
  waitLine,
  type SheetRow,
} from '@/features/grading/grade-sheet-format';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';

const REVEAL_MS = 320;
const ARROW_SIZE = 16;
const PRICE_WIDTH = 72;
const FEES_WIDTH = 62;
const KEEP_WIDTH = 78;
const ROW_HEIGHT = 38;
const LINE_HEIGHT = 44;
const TAP_HEIGHT = 48;

type GradeSheetViewProps = {
  sheet: GradingSheet;
  rawPriceUsd: number;
  /** "Cards to check": what the person said about their copy. */
  answer?: GradingCheckResult | null;
  testID: string;
};

/** One line that opens a list of explained choices: "PSA service      Value, $40 ⌄". */
function Choice({ label, value, onPress, testID }: { label: string; value: string; onPress: () => void; testID: string }) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityHint="Explains each choice"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.choice, { borderTopColor: theme.colors.gray200 }]}
      testID={testID}
    >
      <View style={styles.choiceLabel}>
        <Text style={[theme.typography.body, { color: theme.colors.gray700 }]}>{label}</Text>
        <InfoCircle color={theme.colors.gray600} height={ARROW_SIZE} strokeWidth={1.5} width={ARROW_SIZE} />
      </View>
      <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{value}</Text>
      <NavArrowDown color={theme.colors.gray900} height={ARROW_SIZE} strokeWidth={1.5} width={ARROW_SIZE} />
    </Pressable>
  );
}

function TodayLine({ rawPriceUsd, testID }: { rawPriceUsd: number; testID: string }) {
  const theme = useSpotlightTheme();
  const style = [theme.typography.titleXsmallBold, { color: theme.colors.gray900 }];
  return (
    <View accessible style={[styles.today, { borderColor: theme.colors.gray900 }]} testID={testID}>
      <Text style={[style, styles.grow]}>Sell it today, ungraded</Text>
      <Text style={style}>{rawDollars(rawPriceUsd)}</Text>
    </View>
  );
}

function GradeRow({ row, grader, testID }: { row: SheetRow; grader: string; testID: string }) {
  const theme = useSpotlightTheme();
  const { colors, typography } = theme;
  const name = `${grader} ${row.grade}`;
  if (row.price == null || row.keep == null) {
    return (
      <View accessible style={[styles.row, { borderTopColor: colors.gray200 }]} testID={testID}>
        <Text style={[typography.label, styles.grow, { color: colors.gray600 }]}>{name}</Text>
        <Text style={[typography.body, { color: colors.gray600 }]}>No sales found</Text>
      </View>
    );
  }
  return (
    <View
      accessibilityLabel={`${name}${row.fewSales ? ', few sales' : ''}. Sells for ${dollars(row.price)}, fees ${dollars(row.fees)}, you keep ${dollars(row.keep)}`}
      accessible
      style={[styles.row, { borderTopColor: colors.gray200 }]}
      testID={testID}
    >
      <View style={styles.grade}>
        <Text style={[typography.label, { color: colors.gray900 }]}>{name}</Text>
        {row.fewSales ? <Text style={[typography.caption, { color: colors.gray600 }]}>few sales</Text> : null}
      </View>
      <Text numberOfLines={1} style={[typography.body, styles.number, styles.price, { color: colors.gray900 }]}>
        {dollars(row.price)}
      </Text>
      <Text numberOfLines={1} style={[typography.body, styles.number, styles.fees, { color: colors.gray600 }]}>
        {dollars(-row.fees)}
      </Text>
      <Text
        numberOfLines={1}
        style={[typography.titleXsmallBold, styles.number, styles.keep, { color: row.better ? colors.green500 : colors.red500 }]}
        testID={`${testID}-keep`}
      >
        {dollars(row.keep)}
      </Text>
    </View>
  );
}

/** "What grade does it need?": one sentence, the fees, and every grade next to selling it today. */
export function GradeSheetView({ sheet, rawPriceUsd, answer = null, testID }: GradeSheetViewProps) {
  const theme = useSpotlightTheme();
  const reduceMotion = useReduceMotion();
  const services = sheetServices(sheet, rawPriceUsd);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [count, setCount] = useState<number>(PACKAGE_SIZES[0]);
  const [picking, setPicking] = useState<'service' | 'package' | null>(null);
  const service = services.find((item) => item.id === serviceId) ?? services[0];
  if (!service) {
    return null;
  }
  const result = sheetResult(sheet, rawPriceUsd, service, count);
  const color = { good: theme.colors.green500, caution: theme.colors.targetClose, neutral: theme.colors.gray900 };
  const flawed = answer === 'keep_raw' && result.paysAt === '10';
  const headline = flawed ? 'Keep it raw' : result.headline;
  const sub = flawed
    ? `You said it has flaws, and only a ${sheet.grader} 10 pays off.`
    : answer === 'only_at_top' && result.paysAt === '10' ? `${result.sub} Check it under a bright light first.` : result.sub;
  const head = [theme.typography.caption, { color: theme.colors.gray600 }];
  const notes = [movedServiceNote(sheet, result.rows, service), waitLine(sheet, service)].filter(Boolean);
  return (
    <View style={styles.root}>
      <Animated.View
        entering={reduceMotion ? undefined : FadeInDown.duration(REVEAL_MS)}
        key={headline}
        style={styles.verdict}
        testID={`${testID}-verdict`}
      >
        <Text
          accessibilityRole="header"
          style={[theme.typography.titleLarge, { color: flawed ? theme.colors.gray900 : color[result.tone] }]}
          testID={`${testID}-headline`}
        >
          {headline}
        </Text>
        <Text style={[theme.typography.body, { color: theme.colors.gray700 }]} testID={`${testID}-reason`}>{sub}</Text>
      </Animated.View>
      <View>
        <Choice
          label={`${sheet.grader} service`}
          onPress={() => setPicking('service')}
          testID={`${testID}-service`}
          value={`${service.name}, ${dollars(service.feeUsd)}`}
        />
        <Choice
          label="Cards you're sending"
          onPress={() => setPicking('package')}
          testID={`${testID}-package`}
          value={packageLabel(sheet, count, rawPriceUsd)}
        />
      </View>
      <View testID={`${testID}-sheet`}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.head}>
          <Text style={[head, styles.grow]}>Grade</Text>
          <Text style={[head, styles.number, styles.price]}>Sells for</Text>
          <Text style={[head, styles.number, styles.fees]}>Fees</Text>
          <Text style={[head, styles.number, styles.keep]}>You keep</Text>
        </View>
        {result.rows.map((row) => (
          <Fragment key={row.grade}>
            {row.todayAbove ? <TodayLine rawPriceUsd={rawPriceUsd} testID={`${testID}-today`} /> : null}
            <GradeRow grader={sheet.grader} row={row} testID={`${testID}-row-${row.grade}`} />
          </Fragment>
        ))}
        {result.todayLast ? <TodayLine rawPriceUsd={rawPriceUsd} testID={`${testID}-today`} /> : null}
      </View>
      {notes.length > 0 ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID={`${testID}-notes`}>
          {notes.join(' ')}
        </Text>
      ) : null}
      <EventFilterSheet
        note="You're paying for speed. Faster services cost more and take more valuable cards."
        onClose={() => setPicking(null)}
        onSelect={(value) => {
          setServiceId(value);
          setPicking(null);
        }}
        options={services.map((item) => ({ value: item.id, label: `${item.name}, ${dollars(item.feeUsd)}`, detail: serviceDetail(item) }))}
        selected={service.id}
        testID={`${testID}-service-sheet`}
        title={`${sheet.grader} service`}
        visible={picking === 'service'}
      />
      <EventFilterSheet
        note="You pay to ship the package there and back. Sending more cards together splits that cost."
        onClose={() => setPicking(null)}
        onSelect={(value) => {
          setCount(Number(value));
          setPicking(null);
        }}
        options={PACKAGE_SIZES.map((size) => ({ value: String(size), label: packageLabel(sheet, size, rawPriceUsd) }))}
        selected={String(count)}
        testID={`${testID}-package-sheet`}
        title="Cards you're sending"
        visible={picking === 'package'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  choice: {
    alignItems: 'center',
    borderTopWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    gap: spacing.xxs,
    minHeight: TAP_HEIGHT,
  },
  choiceLabel: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  fees: {
    width: FEES_WIDTH,
  },
  grade: {
    alignItems: 'baseline',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  grow: {
    flex: 1,
  },
  head: {
    flexDirection: 'row',
    paddingBottom: spacing.xxs,
  },
  keep: {
    width: KEEP_WIDTH,
  },
  number: {
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  price: {
    width: PRICE_WIDTH,
  },
  root: {
    gap: spacing.md,
  },
  row: {
    alignItems: 'center',
    borderTopWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    minHeight: ROW_HEIGHT,
  },
  today: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.ruleSnapped,
    borderTopWidth: 2,
    flexDirection: 'row',
    minHeight: LINE_HEIGHT,
  },
  verdict: {
    gap: spacing.xxs,
  },
});
