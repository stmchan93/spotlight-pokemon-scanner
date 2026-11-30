import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';

type SheetHeaderProps = {
  align?: 'leading' | 'center';
  leadingAccessory?: ReactNode;
  rightAccessory?: ReactNode;
  showHandle?: boolean;
  style?: StyleProp<ViewStyle>;
  subtitle?: string;
  title: string;
  /** `titleCompact` (default) = Figma Title-medium 19; `title` = Title-large 23. */
  titleStyleVariant?: 'title' | 'titleCompact';
  /**
   * Override the title text style outright (e.g. a compact 14/600 sheet title).
   * Takes precedence over `titleStyleVariant` when provided.
   */
  titleStyle?: StyleProp<TextStyle>;
};

export function SheetHeader({
  align = 'leading',
  leadingAccessory,
  rightAccessory,
  showHandle = false,
  style,
  subtitle,
  title,
  titleStyleVariant = 'titleCompact',
  titleStyle,
}: SheetHeaderProps) {
  const theme = useSpotlightTheme();
  const resolvedTitleStyle =
    titleStyle ?? (titleStyleVariant === 'title' ? theme.typography.titleLarge : theme.typography.titleMedium);

  return (
    <View style={[styles.header, style]}>
      {showHandle ? (
        <View
          style={[
            styles.handle,
            {
              backgroundColor: theme.colors.outlineSubtle,
            },
          ]}
          // Tagged so a screen can assert the ABSENCE of a drag affordance.
          // A composer that must not be dismissable by dragging has to be able
          // to prove there is nothing there suggesting you can.
          testID="sheet-header-handle"
        />
      ) : null}

      <View style={styles.row}>
        {/* A leading title with nothing before it starts at the edge; centred titles keep the slot to stay centred. */}
        {leadingAccessory || align === 'center' ? (
          <View style={styles.accessorySlot}>
            {leadingAccessory}
          </View>
        ) : null}

        <View style={[styles.copy, align === 'center' ? styles.copyCentered : null]}>
          <Text style={[resolvedTitleStyle, align === 'center' ? styles.textCentered : null]}>{title}</Text>
          {subtitle ? (
            <Text
              style={[
                theme.typography.body,
                styles.subtitle,
                align === 'center' ? styles.textCentered : null,
                {
                  color: theme.colors.textSecondary,
                },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>

        <View style={[styles.accessorySlot, styles.accessorySlotRight]}>
          {rightAccessory}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  accessorySlot: {
    justifyContent: 'center',
    minWidth: 40,
  },
  accessorySlotRight: {
    alignItems: 'flex-end',
  },
  copy: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  copyCentered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    alignSelf: 'center',
    borderCurve: 'continuous',
    borderRadius: 999,
    height: 4,
    width: 48,
  },
  header: {
    gap: 14,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  subtitle: {
    maxWidth: '100%',
  },
  textCentered: {
    textAlign: 'center',
  },
});
