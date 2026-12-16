import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Share, StyleSheet, View } from 'react-native';

import type { AssistantProposedAction } from '@spotlight/api-client';
import { Button, Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

type LinkAction = Extract<AssistantProposedAction, { type: 'open_settings' | 'copy_listing' | 'share_link' }>;
type CopyListingAction = Extract<AssistantProposedAction, { type: 'copy_listing' }>;

const COPIED_LABEL_MS = 2000;

function usd(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

/** What "Copy listing" puts on the clipboard: title, price, description (blank parts dropped). */
export function assistantListingText(params: CopyListingAction['params']): string {
  return [params.title, params.priceUsd != null ? usd(params.priceUsd) : null, params.description.trim() || null]
    .filter((part): part is string => Boolean(part))
    .join('\n\n');
}

/*
  A chat answer's link action: a button the app runs on the phone (open Settings,
  copy a listing, share a link). Nothing is written, so no Confirm / Dismiss.
*/
export function AssistantLinkAction({ action }: { action: LinkAction }) {
  const testID = `assistant-link-${action.type}`;
  switch (action.type) {
    case 'open_settings':
      return (
        <Button
          label={action.params.label}
          labelStyleVariant="control"
          onPress={() => {
            capturePostHogEvent(AnalyticsEvent.assistantOpenSettingsTapped);
            void Linking.openSettings().catch(() => undefined);
          }}
          size="sm"
          style={styles.single}
          testID={testID}
          variant="dark"
        />
      );
    case 'share_link':
      return (
        <Button
          label={action.params.label}
          labelStyleVariant="control"
          onPress={() => {
            capturePostHogEvent(AnalyticsEvent.assistantShareLinkTapped);
            const { url } = action.params;
            // iOS shares `url` as a link (adding `message` too would paste it twice);
            // Android's share sheet ignores `url`, so the link rides in `message`.
            void Share.share(Platform.OS === 'ios' ? { url, message: '' } : { message: url }).catch(() => undefined);
          }}
          size="sm"
          style={styles.single}
          testID={testID}
          variant="dark"
        />
      );
    case 'copy_listing':
      return <AssistantListingCard action={action} testID={testID} />;
  }
}

function AssistantListingCard({ action, testID }: { action: CopyListingAction; testID: string }) {
  const theme = useSpotlightTheme();
  const { params } = action;
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
  }, []);

  const copy = useCallback(() => {
    capturePostHogEvent(AnalyticsEvent.assistantListingCopied, params.cardId ? { card_id: params.cardId } : undefined);
    void Clipboard.setStringAsync(assistantListingText(params))
      .then(() => {
        void Haptics.selectionAsync().catch(() => undefined);
        setCopied(true);
        if (timerRef.current) {
          clearTimeout(timerRef.current);
        }
        timerRef.current = setTimeout(() => setCopied(false), COPIED_LABEL_MS);
      })
      .catch(() => undefined);
  }, [params]);

  const openMarketplace = useCallback(() => {
    if (!params.marketplaceUrl) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.assistantMarketplaceOpened, params.cardId ? { card_id: params.cardId } : undefined);
    void Linking.openURL(params.marketplaceUrl).catch(() => undefined);
  }, [params]);

  return (
    <View
      style={[styles.card, { backgroundColor: theme.colors.gray50, borderColor: theme.colors.gray200 }]}
      testID={testID}
    >
      <Text numberOfLines={2} style={theme.typography.bodyStrong} testID={`${testID}-title`}>
        {params.title}
      </Text>
      {params.priceUsd != null ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID={`${testID}-price`}>
          {`Suggested price ${usd(params.priceUsd)}`}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        <Button
          label={copied ? 'Copied' : 'Copy listing'}
          labelStyleVariant="control"
          onPress={copy}
          size="sm"
          style={styles.button}
          testID={`${testID}-copy`}
          variant="dark"
        />
        {params.marketplaceUrl ? (
          <Button
            label="Open marketplace"
            labelStyleVariant="control"
            onPress={openMarketplace}
            size="sm"
            style={styles.button}
            testID={`${testID}-open`}
            variant="outline"
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  single: {
    alignSelf: 'flex-start',
  },
  card: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    borderWidth: 1,
    gap: spacing.xxs,
    padding: spacing.xs,
  },
  buttons: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  button: {
    flex: 1,
  },
});
