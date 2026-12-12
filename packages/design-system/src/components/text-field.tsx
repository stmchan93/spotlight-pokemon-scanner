import { forwardRef, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
  View,
} from 'react-native';

import { useSpotlightTheme } from '../theme';
import { MAX_FONT_SIZE_MULTIPLIER } from '../tokens';
import { usePlaceholderTypography } from './use-placeholder-typography';

/**
 * `filled` is the default rounded, tinted field used across forms and sheets.
 * `underline` is the bare single-rule field — no fill, no box, just a bottom
 * rule — used where the input IS the content of the surface rather than one row
 * of a form (the New Collection name field, Figma 3357:9430).
 */
type TextFieldVariant = 'filled' | 'underline';

type TextFieldProps = Omit<TextInputProps, 'style'> & {
  containerStyle?: StyleProp<ViewStyle>;
  helperText?: string;
  inputStyle?: StyleProp<TextStyle>;
  label?: string;
  /** Eyebrow colour: `secondary` (default, textSecondary) or `muted` gray-500 (Figma 216:147, the filter sheet's MIN/MAX). */
  labelTone?: 'secondary' | 'muted';
  /** In-box eyebrow shown above the value only once the field has text. */
  floatingLabel?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  variant?: TextFieldVariant;
};

export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField({
  containerStyle,
  helperText,
  inputStyle,
  label,
  labelTone = 'secondary',
  floatingLabel,
  leading,
  placeholderTextColor,
  trailing,
  variant = 'filled',
  ...inputProps
}: TextFieldProps, ref) {
  const theme = useSpotlightTheme();

  /*
    `typography.body` MINUS its lineHeight.

    iOS lays a TextInput's text on exactly the line box it is given, and the
    token's tight box leaves the descenders of "g", "y" and "p" clipped off at
    the bottom of the field. `Text` is unaffected and keeps
    the token as written — only an input needs the platform's own line box.

    Multiline keeps the token: the clip is a single-line problem, and without a
    lineHeight each wrapped line falls back to the font's loose default leading.
  */
  const { lineHeight: _lineHeight, ...singleLineTypography } = theme.typography.body;
  const inputTypography = inputProps.multiline ? theme.typography.body : singleLineTypography;
  const { onChangeText, placeholderStyle } = usePlaceholderTypography(inputProps);
  const showFloatingLabel = Boolean(floatingLabel) && Boolean(inputProps.value);

  return (
    <View style={styles.fieldWrap}>
      {label ? (
        <Text
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          style={[theme.typography.overline, labelTone === 'muted' ? { color: theme.colors.gray500 } : null]}
        >
          {/* Field eyebrows are Overline set in capitals (Figma 216:147 "EMAIL");
              uppercased in JS so iOS measures the capitals, not the source. */}
          {label.toUpperCase()}
        </Text>
      ) : null}
      <View
        style={[
          styles.container,
          variant === 'underline'
            ? {
                backgroundColor: 'transparent',
                borderBottomWidth: theme.borderWidths.rule,
                // Figma draws the rule at gray/400 — a touch darker than the
                // outline used on filled fields, so it reads on white.
                borderColor: theme.colors.gray400,
                borderCurve: 'continuous',
                borderRadius: 0,
                borderWidth: 0,
                paddingHorizontal: 0,
              }
            : {
                backgroundColor: theme.colors.fieldLight,
                borderColor: theme.colors.outlineSubtle,
              },
          containerStyle,
        ]}
      >
        {leading}
        {showFloatingLabel ? (
          <Text
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            style={[
              theme.typography.overline,
              styles.floatingLabel,
              { color: theme.colors.gray500, left: variant === 'underline' ? 0 : theme.spacing.sm },
            ]}
            testID={inputProps.testID ? `${inputProps.testID}-floating-label` : undefined}
          >
            {floatingLabel?.toUpperCase()}
          </Text>
        ) : null}
        <TextInput
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          ref={ref}
          placeholderTextColor={placeholderTextColor ?? theme.colors.textSecondary}
          style={[
            inputTypography,
            styles.input,
            // Reserve the label slot even while empty, so the placeholder sits on the
            // value's baseline and nothing jumps on the first keystroke (Figma 7096:34040).
            floatingLabel ? styles.inputBelowFloatingLabel : null,
            placeholderStyle,
            inputStyle,
          ]}
          {...inputProps}
          onChangeText={onChangeText}
        />
        {trailing}
      </View>
      {helperText ? (
        <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER} style={[theme.typography.caption, styles.helperText]}>
          {helperText}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  fieldWrap: {
    gap: 8,
  },
  // Figma 7096:34040: label sits inside the 48pt box, value drops below it.
  floatingLabel: {
    position: 'absolute',
    top: 2,
  },
  helperText: {},
  input: {
    flex: 1,
  },
  inputBelowFloatingLabel: {
    paddingTop: 14,
  },
});
