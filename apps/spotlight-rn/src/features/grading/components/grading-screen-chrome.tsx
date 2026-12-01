import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

type GradingScreenChromeProps = {
  title: string;
  onClose: () => void;
  /** Slide-up screens close with ✕; a screen pushed inside the sheet goes back. */
  glyph?: 'close' | 'back';
  children: ReactNode;
  testID: string;
};

/** Shared frame for the grading screens: glass ✕, title, scrolling body. */
export function GradingScreenChrome({ title, onClose, glyph = 'close', children, testID }: GradingScreenChromeProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding();
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <View style={[styles.header, { paddingHorizontal: theme.layout.pageGutter }]}>
        <ChromeBackButton glyph={glyph} onPress={onClose} testID={`${testID}-close`} />
        <Text numberOfLines={1} style={[theme.typography.titleMedium, styles.title, { color: theme.colors.gray900 }]}>
          {title}
        </Text>
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: bottomPadding, paddingHorizontal: theme.layout.pageGutter },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.lg,
    paddingTop: spacing.sm,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingTop: spacing.xxs,
  },
  safeArea: {
    flex: 1,
  },
  title: {
    flex: 1,
  },
});
