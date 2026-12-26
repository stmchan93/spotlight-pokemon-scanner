import { Bell } from 'iconoir-react-native';
import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { Button, Text, borderWidths, layout, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { openNotificationSettings } from '@/features/notifications/push-notifications';
import { usePushPermissionPrompt } from '@/features/notifications/use-push-registration';

/**
 * Shown once someone has just started a free trial: the reminder the paywall
 * promises is a push, so it only arrives with notifications on. Renders nothing
 * until the permission has been read, and nothing once it is granted. The system
 * dialog only ever follows a tap. Shared code path on iOS and Android.
 */
export function TrialReminderRow({ testID }: { testID: string }) {
  const theme = useSpotlightTheme();
  const { enablePushNotifications, isBusy, isEnabled, permission, refresh } = usePushPermissionPrompt();
  // The hook starts at 'undetermined'; wait for the real answer so the row never flashes.
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void refresh().then(() => {
      if (!cancelled) {
        setChecked(true);
      }
    });
    // Back from Settings: hide the row if they turned notifications on there.
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refresh();
      }
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [refresh]);

  if (!checked || isEnabled) {
    return null;
  }
  // Once denied, the system dialog can't appear again: Settings is the only way.
  const denied = permission === 'denied';
  return (
    <View style={[styles.row, { borderColor: theme.colors.gray200 }]} testID={testID}>
      <Bell color={theme.colors.gray900} height={layout.paywallFeatureIconSize} width={layout.paywallFeatureIconSize} />
      <Text style={[theme.typography.body, styles.copy, { color: theme.colors.gray900 }]}>
        Turn on notifications so we can remind you before your trial ends.
      </Text>
      <Button
        disabled={isBusy}
        label={denied ? 'Open Settings' : 'Turn on'}
        onPress={() => {
          void (denied ? openNotificationSettings() : enablePushNotifications());
        }}
        size="sm"
        testID={`${testID}-enable`}
        variant="dark"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  copy: {
    flex: 1,
  },
  row: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    borderWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.sm,
  },
});
