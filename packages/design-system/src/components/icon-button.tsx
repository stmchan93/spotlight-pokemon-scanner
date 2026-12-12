import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { useSpotlightTheme } from '../theme';

export type IconButtonVariant =
  | 'elevated'
  | 'brand'
  | 'ghost'
  | 'outlined'
  | 'hairline'
  | 'filled'
  | 'subtle'
  | 'dark';
export type IconButtonShape = 'circle' | 'rounded';

type IconButtonProps = {
  accessibilityLabel: string;
  children: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
  /** Toggle buttons (e.g. 👍/👎): exposed to screen readers as the selected state. */
  selected?: boolean;
  size?: number;
  /**
   * 'circle' (default) renders a fully round button. 'rounded' renders a
   * rounded square (radii.sm) — used for the Collection / Wishlist view-mode
   * toggle per Figma node 773-1720.
   */
  shape?: IconButtonShape;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  variant?: IconButtonVariant;
};

/** Default button diameter. */
export const iconButtonDefaultSize = 34;
/** Glyph edge for a default-size button: half its diameter. */
export const iconButtonDefaultGlyphSize = iconButtonDefaultSize / 2;

export function IconButton({
  accessibilityLabel,
  children,
  disabled = false,
  onPress,
  selected,
  size = iconButtonDefaultSize,
  shape = 'circle',
  style,
  testID,
  variant = 'elevated',
}: IconButtonProps) {
  const theme = useSpotlightTheme();

  const colors =
    variant === 'brand'
      ? {
          backgroundColor: theme.colors.brand,
          borderColor: theme.colors.brand,
        }
      : variant === 'ghost'
        ? {
            backgroundColor: 'transparent',
            borderColor: 'transparent',
          }
        : variant === 'subtle'
          ? {
              // Filled gray circle, no visible border (Figma 992:7737/7741 —
              // card-detail back/share). gray50 reads as a soft chip on white.
              backgroundColor: theme.colors.gray50,
              borderColor: 'transparent',
            }
        : variant === 'filled'
          ? {
              // Borderless gray-100 square (Figma 5722:21021 view toggle).
              backgroundColor: theme.colors.gray100,
              borderColor: 'transparent',
            }
        : variant === 'dark'
          ? {
              // Solid gray-900 square: Search's filter button with filters on
              // (Figma 6813:15715). The caller draws its glyph white.
              backgroundColor: theme.colors.gray900,
              borderColor: theme.colors.gray900,
            }
        : variant === 'outlined'
          ? {
              backgroundColor: theme.colors.gray0,
              borderColor: theme.colors.gray300,
            }
        : variant === 'hairline'
          ? {
              // No fill, gray-200 hairline: Search's filter square (Figma 6876:2868).
              backgroundColor: 'transparent',
              borderColor: theme.colors.gray200,
            }
          : {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.outlineSubtle,
            };

  const borderRadius = shape === 'rounded' ? theme.radii.sm : size / 2;

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          height: size,
          width: size,
          borderRadius,
          // Smooth corners on the rounded square; a circle stays a true circle.
          ...(shape === 'rounded' ? { borderCurve: 'continuous' as const } : null),
          backgroundColor: colors.backgroundColor,
          borderColor: colors.borderColor,
          opacity: disabled ? 0.45 : pressed ? 0.84 : 1,
        },
        style,
      ]}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderWidth: 1,
    justifyContent: 'center',
  },
});
