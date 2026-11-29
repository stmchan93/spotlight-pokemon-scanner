import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import type { GradingSubmission, GradingSubmissionItem } from '@spotlight/api-client';
import {
  Button,
  CardThumbnail,
  PillButton,
  SectionHeader,
  StateCard,
  Text,
  borderWidths,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import {
  GRADER_TIER_OPTIONS,
  itemTierLabel,
  shortDate,
  signedUsd,
  submissionCopyText,
  submissionTotals,
  submissionWarnings,
  tiersFor,
  usd,
} from '@/features/grading/grading-format';
import { useGradingSubmissions } from '@/features/grading/grading-submission-store';

type GradingSubmissionScreenProps = {
  onClose: () => void;
};

function itemKey(item: { cardId: string; variant: string | null }) {
  return `${item.cardId}|${item.variant ?? ''}`;
}

function ItemRow({
  item,
  editable,
  badge,
  busy,
  onChange,
  onRemove,
}: {
  item: GradingSubmissionItem;
  editable: boolean;
  badge?: string | null;
  busy?: boolean;
  onChange?: (change: { grader?: string; tier?: string }) => void;
  onRemove?: () => void;
}) {
  const theme = useSpotlightTheme();
  const [picking, setPicking] = useState(false);
  const key = itemKey(item);
  // Static fee-file ids, plus the item's own tier when the server uses another.
  const known = tiersFor(item.grader);
  const tiers = known.some((tier) => tier.id === item.tier)
    ? known
    : [...known, { id: item.tier, label: itemTierLabel(item) }];
  return (
    <View style={[styles.item, { borderBottomColor: theme.colors.gray200 }]} testID={`grading-submission-item-${key}`}>
      <View style={styles.itemMain}>
        <CardThumbnail size="sm" source={item.imageUrl ? { uri: item.imageUrl } : null} />
        <View style={styles.itemCopy}>
          <Text numberOfLines={1} style={[theme.typography.label, { color: theme.colors.gray900 }]}>{item.name}</Text>
          {item.setName || item.number ? (
            <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
              {[item.setName, item.number ? `#${item.number.replace(/^#/, '')}` : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {badge ? (
            <Text style={[theme.typography.captionMedium, { color: theme.colors.brandStrong }]} testID={`grading-submission-item-${key}-badge`}>
              {badge}
            </Text>
          ) : editable ? (
            <PillButton
              label={`${item.grader} · ${itemTierLabel(item)}`}
              labelRole="caption"
              onPress={() => setPicking((open) => !open)}
              selected={picking}
              size="sm"
              style={styles.pickerPill}
              testID={`grading-submission-item-${key}-picker`}
              tone="filter"
            />
          ) : (
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
              {`${item.grader} · ${itemTierLabel(item)}`}
            </Text>
          )}
        </View>
        <View style={styles.itemRight}>
          {item.feeUsd != null ? (
            <Text style={[theme.typography.caption, { color: theme.colors.gray700 }]}>{`${usd(item.feeUsd)} fee`}</Text>
          ) : null}
          {item.expectedNetUsd != null ? (
            <Text style={[theme.typography.caption, { color: item.expectedNetUsd >= 0 ? theme.colors.green500 : theme.colors.red500 }]}>
              {signedUsd(item.expectedNetUsd)}
            </Text>
          ) : null}
          {editable && onRemove ? (
            <Pressable
              accessibilityLabel={`Remove ${item.name}`}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={onRemove}
              testID={`grading-submission-item-${key}-remove`}
            >
              <Text style={[theme.typography.captionMedium, { color: theme.colors.dangerStrong }]}>Remove</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {editable && picking && onChange ? (
        <View style={styles.pickers} testID={`grading-submission-item-${key}-options`}>
          <View style={styles.pickerRow}>
            {GRADER_TIER_OPTIONS.map((option) => (
              <PillButton
                key={option.grader}
                label={option.grader}
                onPress={() => {
                  if (option.grader !== item.grader) {
                    onChange({ grader: option.grader, tier: option.tiers[0]?.id ?? item.tier });
                  }
                }}
                selected={option.grader === item.grader}
                testID={`grading-submission-item-${key}-grader-${option.grader}`}
                tone="option"
              />
            ))}
          </View>
          <View style={styles.pickerRow}>
            {tiers.map((tier) => (
              <PillButton
                key={tier.id}
                label={tier.label}
                onPress={() => {
                  if (tier.id !== item.tier) {
                    onChange({ tier: tier.id });
                  }
                }}
                selected={tier.id === item.tier}
                testID={`grading-submission-item-${key}-tier-${tier.id}`}
                tone="option"
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function TotalsBlock({ submission }: { submission: GradingSubmission }) {
  const theme = useSpotlightTheme();
  const totals = submissionTotals(submission);
  const line = (label: string, value: string, testID: string, strong = false) => (
    <View style={styles.totalRow} testID={testID}>
      <Text style={[strong ? theme.typography.label : theme.typography.body, styles.totalLabel, { color: theme.colors.gray900 }]}>{label}</Text>
      <Text style={[strong ? theme.typography.label : theme.typography.body, { color: theme.colors.gray900 }]}>{value}</Text>
    </View>
  );
  return (
    <View style={[styles.totals, { backgroundColor: theme.colors.gray50 }]} testID="grading-submission-totals">
      {line(`Fees · ${totals.count} card${totals.count === 1 ? '' : 's'}`, usd(totals.feesUsd), 'grading-submission-total-fees')}
      {line('Shipping', usd(totals.shippingUsd), 'grading-submission-total-shipping')}
      {totals.expectedProfitUsd != null
        ? line(`Expected profit if all get a ${totals.hopedGrade}`, signedUsd(totals.expectedProfitUsd), 'grading-submission-total-profit', true)
        : null}
    </View>
  );
}

export function GradingSubmissionScreen({ onClose }: GradingSubmissionScreenProps) {
  const theme = useSpotlightTheme();
  const { submissions, supported, draft, changeItem, markSent } = useGradingSubmissions({ autoLoad: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sent = submissions.filter((submission) => submission.status === 'sent' && submission.items.length > 0);
  const activeDraft = draft && draft.items.length > 0 ? draft : null;

  const run = useCallback(async (task: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }, []);

  const copy = useCallback(async () => {
    if (!activeDraft) {
      return;
    }
    await Clipboard.setStringAsync(submissionCopyText(activeDraft));
    setCopied(true);
  }, [activeDraft]);

  return (
    <GradingScreenChrome onClose={onClose} testID="grading-submission-screen" title="Submission">
      {supported === false ? (
        <StateCard message="Submissions aren’t available yet." testID="grading-submission-unavailable" title="Not available yet" />
      ) : null}
      {supported !== false && !activeDraft && sent.length === 0 ? (
        <StateCard
          message="Add cards from a card’s “Should I grade this?” or from Plan my grading."
          testID="grading-submission-empty"
          title="No submission yet"
        />
      ) : null}
      {activeDraft ? (
        <View style={styles.section} testID="grading-submission-draft">
          <SectionHeader countText={String(activeDraft.items.length)} size="compact" title="Draft" uppercase />
          {activeDraft.items.map((item) => (
            <ItemRow
              busy={busy}
              editable
              item={item}
              key={itemKey(item)}
              onChange={(change) => run(() => changeItem(activeDraft, item, change), 'Couldn’t change the grader. Try again.')}
              onRemove={() => run(() => changeItem(activeDraft, item, 'remove'), 'Couldn’t remove the card. Try again.')}
            />
          ))}
          <TotalsBlock submission={activeDraft} />
          {submissionWarnings(activeDraft).map((warning) => (
            <View
              key={`${warning.kind}-${warning.message}`}
              style={[styles.warning, { backgroundColor: theme.colors.yellow50 }]}
              testID={`grading-submission-warning-${warning.kind}`}
            >
              <Text style={[theme.typography.caption, { color: theme.colors.gray900 }]}>{warning.message}</Text>
            </View>
          ))}
          {error ? (
            <Text style={[theme.typography.caption, { color: theme.colors.dangerStrong }]} testID="grading-submission-error">
              {error}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button
              label={copied ? 'Copied' : 'Copy list'}
              labelStyleVariant="label"
              onPress={() => { void copy(); }}
              shape="rounded"
              style={styles.action}
              testID="grading-submission-copy"
              variant="outline"
            />
            <Button
              // The server refuses to send an empty draft.
              disabled={busy || activeDraft.items.length === 0}
              label="Mark as sent"
              labelStyleVariant="label"
              onPress={() => { void run(() => markSent(activeDraft), 'Couldn’t mark it as sent. Try again.'); }}
              shape="rounded"
              style={styles.action}
              testID="grading-submission-mark-sent"
            />
          </View>
        </View>
      ) : null}
      {sent.map((submission) => {
        const date = shortDate(submission.sentAt);
        return (
          <View key={submission.id} style={styles.section} testID={`grading-submission-sent-${submission.id}`}>
            <SectionHeader
              countText={String(submission.items.length)}
              size="compact"
              title={`Sent${date ? ` ${date}` : ''} · ${submission.grader}`}
              uppercase
            />
            {submission.items.map((item) => (
              <ItemRow
                badge={`At ${item.grader}${date ? ` · sent ${date}` : ''}`}
                editable={false}
                item={item}
                key={itemKey(item)}
              />
            ))}
          </View>
        );
      })}
    </GradingScreenChrome>
  );
}

const styles = StyleSheet.create({
  action: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  item: {
    borderBottomWidth: borderWidths.ruleSnapped,
    gap: spacing.xxs,
    paddingVertical: spacing.xxs,
  },
  itemCopy: {
    alignItems: 'flex-start',
    flex: 1,
    gap: spacing.xxxs,
  },
  itemMain: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  itemRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  pickerPill: {
    alignSelf: 'flex-start',
  },
  pickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  pickers: {
    gap: spacing.xxs,
  },
  section: {
    gap: spacing.xs,
  },
  totalLabel: {
    flex: 1,
  },
  totalRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  totals: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    gap: spacing.xxxs,
    padding: spacing.sm,
  },
  warning: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    padding: spacing.xs,
  },
});
