import { Check } from 'iconoir-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Button,
  SheetHeader,
  SheetSurface,
  Text,
  borderWidths,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

const CHECK_SIZE = 20;
const ROW_MIN_HEIGHT = 52;

/** `detail`: a second, quieter line that explains the choice. */
export type EventFilterOption = { value: string; label: string; detail?: string | null };

type EventFilterSheetProps = {
  visible: boolean;
  title: string;
  /** A sentence or two under the title. */
  note?: string;
  options: readonly EventFilterOption[];
  selected: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  testID: string;
};

/** The Location / Date dropdowns on Events: one pick, applied on tap. */
export function EventFilterSheet({ visible, title, note, options, selected, onSelect, onClose, testID }: EventFilterSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel={`Close ${title.toLowerCase()} options`}
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdrop}
          testID={`${testID}-backdrop`}
        />
        <SheetSurface style={{ paddingBottom: Math.max(insets.bottom, spacing.md) }} testID={testID}>
          <SheetHeader title={title} />
          {note ? (
            <Text style={[theme.typography.body, styles.note, { color: theme.colors.gray700 }]} testID={`${testID}-note`}>{note}</Text>
          ) : null}
          <ScrollView style={styles.list}>
            {options.map((option) => {
              const isSelected = option.value === selected;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(option.value)}
                  style={({ pressed }) => [
                    styles.row,
                    { borderBottomColor: theme.colors.gray200, opacity: pressed ? 0.7 : 1 },
                  ]}
                  testID={`${testID}-option-${option.value}`}
                >
                  <View style={[styles.label, option.detail ? styles.withDetail : null]}>
                    <Text
                      numberOfLines={1}
                      style={[
                        isSelected ? theme.typography.bodyStrong : theme.typography.body,
                        { color: theme.colors.gray900 },
                      ]}
                    >
                      {option.label}
                    </Text>
                    {option.detail ? (
                      <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>{option.detail}</Text>
                    ) : null}
                  </View>
                  {isSelected ? <Check color={theme.colors.gray900} height={CHECK_SIZE} width={CHECK_SIZE} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
          <Button label="Cancel" onPress={onClose} size="lg" testID={`${testID}-cancel`} variant="outline" />
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Same dim as the other bottom sheets.
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  label: {
    flex: 1,
  },
  list: {
    marginBottom: spacing.md,
    maxHeight: 360,
  },
  note: {
    marginBottom: spacing.xs,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.rule,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: ROW_MIN_HEIGHT,
  },
  withDetail: {
    paddingVertical: spacing.xs,
  },
});
