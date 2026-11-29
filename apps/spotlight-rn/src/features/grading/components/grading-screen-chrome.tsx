import type { ReactNode, RefObject } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';

type GradingScreenChromeProps = {
  title: string;
  onClose: () => void;
  /** Slide-up screens close with ✕; a screen pushed inside the sheet goes back. */
  glyph?: 'close' | 'back';
  children: ReactNode;
  /** Floats over the bottom (toasts). */
  overlay?: ReactNode;
  /** For screens that scroll to a section. */
  scrollRef?: RefObject<ScrollView | null>;
  testID: string;
};

/** Shared frame for the grading screens: glass ✕, title, scrolling body. */
export function GradingScreenChrome({ title, onClose, glyph = 'close', children, overlay, scrollRef, testID }: GradingScreenChromeProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <View style={[styles.header, { paddingHorizontal: theme.layout.pageGutter }]}>
        <ChromeBackButton glyph={glyph} onPress={onClose} testID={`${testID}-close`} />
        <Text numberOfLines={1} style={[theme.typography.titleMedium, styles.title, { color: theme.colors.gray900 }]}>
          {title}
        </Text>
      </View>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + spacing.xxxl, paddingHorizontal: theme.layout.pageGutter },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
      {overlay}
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
