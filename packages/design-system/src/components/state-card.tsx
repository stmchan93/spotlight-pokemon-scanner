import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useSpotlightTheme } from '../theme';
import { type ButtonVariant } from './button';
import { Text } from './scaled-text';

type StateCardProps = {
  actionLabel?: string;
  actionTestID?: string;
  /** @deprecated Kept for call-site compatibility; the action is always a plain text link now. */
  actionVariant?: ButtonVariant;
  /** @deprecated Always centered now. */
  centered?: boolean;
  loading?: boolean;
  message: string;
  onActionPress?: () => void;
  /** A low-emphasis text action under the main one ("Show name matches instead"). */
  secondaryActionLabel?: string;
  secondaryActionTestID?: string;
  onSecondaryActionPress?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  title: string;
  /** @deprecated No surface any more; every variant renders the same. */
  variant?: 'elevated' | 'muted' | 'field';
};

/**
 * Chromeless loading / empty / error state (owner, 2026-12-20: "super simple",
 * no box). No border, fill, or shadow — centered text on the page itself, the
 * same look as `InlineLoader`.
 *
 * - `loading`: spinner over the title in secondary gray. The message is
 *   dropped so a load reads as one quiet line.
 * - otherwise: title, a secondary-gray message, and the action as a brand-
 *   colored text link (no filled button).
 */
export function StateCard({
  actionLabel,
  actionTestID,
  loading = false,
  message,
  onActionPress,
  secondaryActionLabel,
  secondaryActionTestID,
  onSecondaryActionPress,
  style,
  testID,
  title,
}: StateCardProps) {
  const theme = useSpotlightTheme();

  if (loading) {
    return (
      <View accessibilityLabel={title} style={[styles.root, style]} testID={testID}>
        <ActivityIndicator color={theme.colors.textSecondary} />
        <Text style={[theme.typography.body, styles.text, { color: theme.colors.gray600 }]}>{title}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.root, style]} testID={testID}>
      <View style={styles.copy}>
        <Text style={[theme.typography.bodyMedium, styles.text, { color: theme.colors.textPrimary }]}>{title}</Text>
        {message ? (
          <Text style={[theme.typography.body, styles.text, { color: theme.colors.gray600 }]}>{message}</Text>
        ) : null}
      </View>
      {actionLabel && onActionPress ? (
        <Pressable
          accessibilityLabel={actionLabel}
          accessibilityRole="button"
          hitSlop={12}
          onPress={onActionPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          testID={actionTestID}
        >
          <Text style={[theme.typography.control, { color: theme.colors.brand }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
      {secondaryActionLabel && onSecondaryActionPress ? (
        <Pressable
          accessibilityLabel={secondaryActionLabel}
          accessibilityRole="button"
          hitSlop={8}
          onPress={onSecondaryActionPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          testID={secondaryActionTestID}
        >
          <Text style={[theme.typography.control, { color: theme.colors.textSecondary }]}>{secondaryActionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  copy: {
    alignItems: 'center',
    gap: 4,
  },
  root: {
    alignItems: 'center',
    gap: 14,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 32,
  },
  text: {
    textAlign: 'center',
  },
});
