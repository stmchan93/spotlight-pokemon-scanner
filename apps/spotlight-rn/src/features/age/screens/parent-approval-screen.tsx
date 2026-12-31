import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Text, useSpotlightTheme } from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { askParent, canAskParent } from '@/features/age/change-notice';

/** Shown instead of the Pro plans while a parent still has to agree to them. */
export function ParentApprovalScreen({ onClose }: { onClose: () => void }) {
  const theme = useSpotlightTheme();
  const [state, setState] = useState<'idle' | 'asking' | 'sent' | 'failed'>('idle');

  const handleAsk = useCallback(async () => {
    setState('asking');
    setState((await askParent()) ? 'sent' : 'failed');
  }, []);

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.colors.canvas, padding: theme.layout.pageGutter }]}
      testID="parent-approval-screen"
    >
      <View style={styles.close}>
        <ChromeBackButton glyph="close" onPress={onClose} testID="parent-approval-close" />
      </View>
      <View style={[styles.body, { gap: theme.spacing.lg }]}>
        <View style={{ gap: theme.spacing.sm }}>
          <Text style={[theme.typography.display, { color: theme.colors.textPrimary }]}>
            Ask a parent first
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {canAskParent
              ? 'A parent or guardian needs to approve Ekalight Pro. We’ll unlock it once they say yes.'
              : 'A parent or guardian needs to approve Ekalight Pro. They can answer Google Play’s request on their phone.'}
          </Text>
          {state === 'sent' || state === 'failed' ? (
            <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
              {state === 'sent' ? 'Request sent.' : 'Couldn’t send the request. Please try again.'}
            </Text>
          ) : null}
        </View>
        {canAskParent ? (
          <Button
            disabled={state === 'asking'}
            label={state === 'asking' ? 'Asking…' : 'Ask again'}
            onPress={() => void handleAsk()}
            size="lg"
            testID="parent-approval-ask"
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    justifyContent: 'center',
  },
  close: {
    alignItems: 'flex-end',
  },
  screen: {
    flex: 1,
  },
});
