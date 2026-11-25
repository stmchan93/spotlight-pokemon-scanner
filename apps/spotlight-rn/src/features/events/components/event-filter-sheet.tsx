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

export type EventFilterOption = { value: string; label: string };

type EventFilterSheetProps = {
  visible: boolean;
  title: string;
  options: readonly EventFilterOption[];
  selected: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  testID: string;
};

/** The Location / Date dropdowns on Events: one pick, applied on tap. */
export function EventFilterSheet({ visible, title, options, selected, onSelect, onClose, testID }: EventFilterSheetProps) {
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
                  <Text
                    numberOfLines={1}
                    style={[
                      isSelected ? theme.typography.bodyStrong : theme.typography.body,
                      styles.label,
                      { color: theme.colors.gray900 },
                    ]}
                  >
                    {option.label}
                  </Text>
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
});
