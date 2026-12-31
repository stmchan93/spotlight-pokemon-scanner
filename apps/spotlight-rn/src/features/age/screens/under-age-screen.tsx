import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Text, useSpotlightTheme } from '@spotlight/design-system';

import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

/** Replaces the whole app when the store says the person is under 13. */
export function UnderAgeScreen({
  hasAccount,
  onCheckAgain,
}: {
  hasAccount: boolean;
  onCheckAgain: () => Promise<void>;
}) {
  const theme = useSpotlightTheme();
  const auth = useAuth();
  const { spotlightRepository } = useAppServices();
  const [busy, setBusy] = useState<'check' | 'delete' | null>(null);

  const handleCheckAgain = useCallback(async () => {
    setBusy('check');
    await onCheckAgain();
    setBusy(null);
  }, [onCheckAgain]);

  const deleteAccount = useCallback(async () => {
    setBusy('delete');
    try {
      await spotlightRepository.deleteAccount();
      await auth.signOut();
    } catch {
      Alert.alert('Could not delete account', 'Please try again.');
    }
    setBusy(null);
  }, [auth, spotlightRepository]);

  const handleDelete = useCallback(() => {
    Alert.alert(
      'Delete account',
      'This permanently deletes the account and its collection. It does not cancel a subscription.',
      [
        { style: 'cancel', text: 'Cancel' },
        { onPress: () => void deleteAccount(), style: 'destructive', text: 'Delete' },
      ],
    );
  }, [deleteAccount]);

  return (
    <SafeAreaView
      style={[
        styles.screen,
        { backgroundColor: theme.colors.canvas, gap: theme.spacing.lg, padding: theme.layout.pageGutter },
      ]}
      testID="under-age-screen"
    >
      <View style={{ gap: theme.spacing.sm }}>
        <Text style={[theme.typography.display, { color: theme.colors.textPrimary }]}>
          Ekalight is for ages 13 and up.
        </Text>
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          Your device says you’re under 13. If that’s wrong, a parent or guardian can fix the age in
          the device’s account settings.
        </Text>
      </View>
      <Button
        disabled={busy !== null}
        label={busy === 'check' ? 'Checking…' : 'Check again'}
        onPress={() => void handleCheckAgain()}
        size="lg"
        testID="under-age-check-again"
      />
      {hasAccount ? (
        <Button
          disabled={busy !== null}
          label={busy === 'delete' ? 'Deleting…' : 'Delete account'}
          onPress={handleDelete}
          size="lg"
          testID="under-age-delete"
          variant="outline"
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    justifyContent: 'center',
  },
});
