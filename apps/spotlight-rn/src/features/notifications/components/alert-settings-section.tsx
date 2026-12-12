import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import type { AlertPreferences } from '@spotlight/api-client';
import { Text, borderWidths, useSpotlightTheme } from '@spotlight/design-system';

import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { resolveDeviceTimeZone } from '@/features/notifications/push-notifications';
import { usePushPermissionPrompt } from '@/features/notifications/use-push-registration';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

type AlertKey = keyof AlertPreferences;

const PREF_ANALYTICS_NAME: Record<AlertKey, 'price_moves' | 'weekly_summary' | 'deals' | 'milestones'> = {
  dealAlertsEnabled: 'deals',
  milestoneAlertsEnabled: 'milestones',
  priceMovesEnabled: 'price_moves',
  weeklySummaryEnabled: 'weekly_summary',
};

const ROWS: { key: AlertKey; title: string; description: string; testID: string }[] = [
  {
    description: 'When a card you own or watch jumps 10%+ (at most once a week)',
    key: 'priceMovesEnabled',
    testID: 'alert-settings-price-moves',
    title: 'Price moves',
  },
  {
    description: 'On the 1st: how your collection did last month',
    key: 'weeklySummaryEnabled',
    testID: 'alert-settings-weekly-summary',
    title: 'Monthly summary',
  },
  {
    description: 'When your collection passes $1,000, $5,000 and more',
    key: 'milestoneAlertsEnabled',
    testID: 'alert-settings-milestones',
    title: 'Collection milestones',
  },
  {
    description: 'Watched cards listed well below market',
    key: 'dealAlertsEnabled',
    testID: 'alert-settings-deals',
    title: 'Deals under market',
  },
];

const DEFAULT_PREFS: AlertPreferences = {
  dealAlertsEnabled: true,
  milestoneAlertsEnabled: true,
  priceMovesEnabled: true,
  weeklySummaryEnabled: true,
};

export type AlertSettingsSectionProps = {
  testID?: string;
};

/**
 * Alert switches, shown inline on the Account screen. One switch per push kind, nothing else. The anti-spam limits (1 push a day,
 * quiet hours, per-card cooldown) are enforced server-side and silently.
 *
 * Each switch shows pref AND OS permission, like the Account deal toggle did:
 * a switch that reads ON while iOS drops every push would be a lie. Turning one
 * ON without permission is the deliberate tap that may spend the iOS prompt.
 */
export function AlertSettingsSection({ testID = 'alert-settings' }: AlertSettingsSectionProps) {
  const theme = useSpotlightTheme();
  const { spotlightRepository } = useAppServices();
  const {
    enablePushNotifications,
    isBusy: permissionBusy,
    isEnabled: permissionGranted,
    refresh: refreshPermission,
  } = usePushPermissionPrompt();

  // Ekalight Pro: eBay listing alerts ("Deals under market") are Pro while the flag is on.
  const { gateActive: proGateActive, requirePro } = useProGate();
  const [prefs, setPrefs] = useState<AlertPreferences>(DEFAULT_PREFS);
  const [busyKey, setBusyKey] = useState<AlertKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    void spotlightRepository
      .fetchAlertPreferences()
      .then((next) => {
        if (!cancelled) {
          setPrefs(next);
        }
      })
      .catch(() => {
        // The repository already degrades to the defaults.
      });
    return () => {
      cancelled = true;
    };
  }, [spotlightRepository]);

  const handleToggle = useCallback(
    async (key: AlertKey, nextEnabled: boolean) => {
      if (busyKey || permissionBusy) {
        return;
      }
      // Turning listing alerts ON is the paywall moment; turning them off stays free.
      if (key === 'dealAlertsEnabled' && nextEnabled && requirePro('listing_alerts')) {
        return;
      }
      const previous = prefs;
      setPrefs({ ...previous, [key]: nextEnabled });
      setBusyKey(key);
      try {
        if (nextEnabled && !permissionGranted) {
          const granted = await enablePushNotifications();
          if (!granted) {
            // enablePushNotifications has already explained itself.
            setPrefs(previous);
            return;
          }
        }
        const result = await spotlightRepository.updateAlertPreferences({
          [key]: nextEnabled,
          timezone: resolveDeviceTimeZone(),
        });
        if (result.status !== 'ok') {
          setPrefs(previous);
          Alert.alert('Could not update alerts', 'Something went wrong. Please try again.');
          return;
        }
        setPrefs(result.prefs);
        capturePostHogEvent(AnalyticsEvent.alertPrefChanged, {
          pref: PREF_ANALYTICS_NAME[key],
          enabled: nextEnabled,
        });
      } finally {
        setBusyKey(null);
        void refreshPermission();
      }
    },
    [busyKey, enablePushNotifications, permissionBusy, permissionGranted, prefs, refreshPermission, requirePro, spotlightRepository],
  );

  return (
    <View testID={testID}>
      {ROWS.map((row, index) => {
        // Locked: the server scans no listings for free users, so it reads OFF.
        const locked = proGateActive && row.key === 'dealAlertsEnabled';
        return (
          <View
            key={row.key}
            style={[
              styles.row,
              {
                borderBottomColor: theme.colors.gray300,
                borderBottomWidth: index === ROWS.length - 1 ? 0 : borderWidths.rule,
                gap: theme.spacing.xs,
                paddingVertical: theme.spacing.sm,
              },
            ]}
          >
            <View style={styles.copy}>
              <Text style={[theme.typography.bodyMedium, { color: theme.colors.textPrimary }]}>
                {row.title}
              </Text>
              <Text style={[theme.typography.captionMedium, { color: theme.colors.gray600 }]}>
                {locked ? `${row.description} · Pro` : row.description}
              </Text>
            </View>
            <Switch
              accessibilityLabel={row.title}
              disabled={busyKey !== null || permissionBusy}
              onValueChange={(next) => {
                void handleToggle(row.key, next);
              }}
              testID={row.testID}
              value={!locked && prefs[row.key] && permissionGranted}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  copy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
  },
});
