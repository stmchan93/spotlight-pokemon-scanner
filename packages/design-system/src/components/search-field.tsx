import { forwardRef, useState, type ReactNode } from 'react';
import {
  Platform,
  StyleSheet,
  TextInput,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
  View,
} from 'react-native';
import { Search as SearchIcon } from 'iconoir-react-native';

import { useSpotlightTheme } from '../theme';
import { MAX_FONT_SIZE_MULTIPLIER, radii, textStyles } from '../tokens';
import { usePlaceholderTypography } from './use-placeholder-typography';
import { GlassSurface, isLiquidGlassAvailable } from './glass-surface';
import { GradientRing } from './gradient-ring';
import { SlidingText } from './sliding-text';
import { useRotatingPlaceholder } from './use-rotating-placeholder';

export type SearchFieldSize = 'default' | 'compact' | 'collection';

/**
 * A `multiline` 'collection' field (the Ask Ekalight composer) grows with its
 * text up to this many lines, then scrolls inside. Same height as the search
 * bar while it holds one line.
 */
export const searchFieldMultilineMaxLines = 5;

/** Height of the 'collection' search bar (and a one-line multiline one). */
export const searchFieldCollectionHeight = 40;
const COLLECTION_HEIGHT = searchFieldCollectionHeight;
const COLLECTION_LINE_HEIGHT = textStyles.label.lineHeight;
const COLLECTION_MULTILINE_PADDING = (COLLECTION_HEIGHT - COLLECTION_LINE_HEIGHT) / 2;
export type SearchFieldSurface = 'default' | 'muted';
/** Height of the `ai` field, level with the 44pt `GlassNavBubble`s beside it. */
export const searchFieldAiHeight = 44;
// Figma 6977:9953: a 20pt glyph stroked 1.875 on its 20 grid = 2.25 on iconoir's 24.
const AI_GLYPH_SIZE = 20;
const AI_GLYPH_STROKE = 2.25;

type SearchFieldProps = Omit<TextInputProps, 'style'> & {
  containerStyle?: StyleProp<ViewStyle>;
  containerTestID?: string;
  inputStyle?: StyleProp<TextStyle>;
  /** Replaces the search glyph; pass `null` for no leading glyph (chat composer). */
  leading?: ReactNode;
  trailing?: ReactNode;
  size?: SearchFieldSize;
  /**
   * Visual surface treatment. 'default' is the standard field bg. 'muted' is
   * the gray/100 bg with no border (Collection / Sales section search).
   */
  surface?: SearchFieldSurface;
  /**
   * `ai` = Search's focused field (Figma 7021:18626): 44pt glass pill with the
   * 1pt Ekalight AI gradient ring, 20pt glyph, 10 insets, 8 gaps. Overrides
   * `size` and `surface`; pass the flare (and any clear button) as `trailing`.
   */
  variant?: 'default' | 'ai';
  /**
   * Capitalises the placeholder only (Figma 5938:16825 "SEARCH BY VENDOR OR
   * HOBBY"); typed text keeps the user's casing. A `textTransform` on the input
   * would uppercase the value too, so the string itself is transformed.
   */
  uppercasePlaceholder?: boolean;
  /**
   * Example queries that take turns with `placeholder` every few seconds while
   * the field is empty and unfocused (the AI search field). Static placeholder
   * under Reduce Motion. Give the input a fixed `accessibilityLabel`.
   */
  placeholderHints?: readonly string[];
};

export const SearchField = forwardRef<TextInput, SearchFieldProps>(function SearchField({
  containerStyle,
  containerTestID,
  inputStyle,
  leading,
  trailing,
  placeholderTextColor,
  placeholder,
  placeholderHints,
  size = 'default',
  surface = 'default',
  uppercasePlaceholder = false,
  variant = 'default',
  ...inputProps
}, ref) {
  const theme = useSpotlightTheme();
  const isAi = variant === 'ai';
  const isCompact = size === 'compact' && !isAi;
  // `ai` takes the collection field's Label 14 type and single-line input.
  const isCollection = size === 'collection' || isAi;
  const isMuted = surface === 'muted' && !isAi;
  const [ringWidth, setRingWidth] = useState(0);
  const isMultiline = Boolean(inputProps.multiline);
  const [isFocused, setIsFocused] = useState(false);
  const { onBlur, onFocus } = inputProps;
  const hasValue = Boolean(inputProps.value);
  const shownPlaceholder = useRotatingPlaceholder(placeholder, placeholderHints, !isFocused && !hasValue);
  // While hints rotate, the placeholder is drawn by SlidingText over the input so
  // each hint slides down into place (a native placeholder can only swap).
  const slidingPlaceholder = Boolean(placeholderHints?.length) && !isFocused && !hasValue;

  const hasGlass = isAi && Platform.OS === 'ios' && isLiquidGlassAvailable();
  const containerThemeStyle: ViewStyle | ViewStyle[] = isAi
    ? hasGlass || Platform.OS === 'android'
      // Android: no elevation (it draws a boxed shadow); the ring is the edge.
      ? { borderColor: 'transparent' }
      : [theme.shadows.glassPill, { backgroundColor: theme.colors.glassFallback, borderColor: 'transparent' }]
    : isMuted
    ? {
        backgroundColor: theme.colors.gray100,
        borderColor: 'transparent',
      }
    : isCompact
      ? {
          backgroundColor: theme.colors.canvasElevated,
          borderColor: theme.colors.searchBorder,
        }
      : {
          backgroundColor: theme.colors.field,
          borderColor: theme.colors.outlineSubtle,
        };

  const sizeStyle = isAi
    ? styles.containerAi
    : isCollection
    ? isMultiline
      ? styles.containerCollectionMultiline
      : styles.containerCollection
    : isCompact
      ? styles.containerCompact
      : styles.containerDefault;

  const inputSizeStyle = isCollection
    ? isMultiline
      ? styles.inputCollectionMultiline
      : styles.inputCollection
    : isCompact
      ? styles.inputCompact
      : null;

  // Typography tokens carry a lineHeight, but on iOS a lineHeight near the
  // fontSize CLIPS the custom font's descenders inside TextInput (the "Lugia's
  // g is cut off" bug — same fix as the auth fields). Strip it and let the
  // font's own metrics size the line; the container height centers the text.
  const inputTypography = isCollection ? theme.typography.label : theme.typography.body;
  // Multiline keeps the token's lineHeight (the clip is a single-line problem)
  // so each wrapped line, and the grown field, has a predictable height.
  const inputTextStyle = isMultiline ? inputTypography : { ...inputTypography, lineHeight: undefined };

  const { onChangeText, placeholderStyle } = usePlaceholderTypography({
    ...inputProps,
    size: isAi ? 'search' : 'default',
  });

  const iconColor = isMuted || isAi ? theme.colors.gray500 : theme.colors.gray400;
  const placeholderColor = placeholderTextColor ?? (isMuted || isAi ? theme.colors.gray500 : theme.colors.gray400);

  return (
    <View
      style={[
        styles.container,
        sizeStyle,
        containerThemeStyle,
        isMuted || isAi ? styles.containerNoBorder : null,
        containerStyle,
      ]}
      onLayout={isAi ? (event) => setRingWidth(event.nativeEvent.layout.width) : undefined}
      testID={containerTestID}
    >
      {isAi ? (
        <GlassSurface
          fallbackColor={theme.colors.glassFallback}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.aiGlass]}
        />
      ) : null}
      {isAi && ringWidth > 0 ? (
        <GradientRing height={searchFieldAiHeight} testID={containerTestID ? `${containerTestID}-ai-ring` : undefined} width={ringWidth} />
      ) : null}
      {leading === undefined ? (
        isAi ? (
          <SearchIcon color={iconColor} height={AI_GLYPH_SIZE} strokeWidth={AI_GLYPH_STROKE} width={AI_GLYPH_SIZE} />
        ) : (
          <SearchIcon color={iconColor} height={16} width={16} />
        )
      ) : leading}
      {slidingPlaceholder ? (
        <SlidingText
          style={styles.slidingPlaceholder}
          testID={containerTestID ? `${containerTestID}-placeholder` : undefined}
          text={(uppercasePlaceholder ? shownPlaceholder?.toUpperCase() : shownPlaceholder) ?? ''}
          textStyle={[inputTextStyle, placeholderStyle, { color: placeholderColor }]}
        />
      ) : null}
      <TextInput
        ref={ref}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        placeholder={uppercasePlaceholder ? shownPlaceholder?.toUpperCase() : shownPlaceholder}
        // Kept (screen readers announce it) but invisible while SlidingText draws it.
        placeholderTextColor={slidingPlaceholder ? 'transparent' : placeholderColor}
        style={[
          inputTextStyle,
          { color: theme.colors.textPrimary },
          styles.input,
          inputSizeStyle,
          placeholderStyle,
          inputStyle,
        ]}
        {...inputProps}
        onBlur={(event) => {
          setIsFocused(false);
          onBlur?.(event);
        }}
        onChangeText={onChangeText}
        onFocus={(event) => {
          setIsFocused(true);
          onFocus?.(event);
        }}
      />
      {trailing}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    borderWidth: 1,
    flexDirection: 'row',
  },
  containerNoBorder: {
    borderWidth: 0,
  },
  // Over the input's text box: the AI field's 10 inset + 20 glyph + 8 gap on the
  // left, the trailing sparkle's room on the right.
  slidingPlaceholder: {
    bottom: 0,
    left: 10 + AI_GLYPH_SIZE + 8,
    position: 'absolute',
    right: 44,
    top: 0,
  },
  containerAi: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    gap: 8,
    height: searchFieldAiHeight,
    paddingHorizontal: 10,
  },
  aiGlass: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  containerDefault: {
    borderCurve: 'continuous',
    borderRadius: 16,
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  containerCompact: {
    borderCurve: 'continuous',
    borderRadius: 999,
    gap: 8,
    height: 44,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  containerCollection: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    gap: 8,
    height: COLLECTION_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  // Grows from the search bar's 40pt: the input owns the vertical padding so
  // one line of Label (18) sits centred exactly as in the single-line field,
  // and trailing controls bottom-align with the last line.
  containerCollectionMultiline: {
    alignItems: 'flex-end',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    gap: 8,
    minHeight: COLLECTION_HEIGHT,
    paddingHorizontal: 12,
  },
  input: {
    flex: 1,
  },
  inputCollectionMultiline: {
    maxHeight: COLLECTION_LINE_HEIGHT * searchFieldMultilineMaxLines + COLLECTION_MULTILINE_PADDING * 2,
    paddingBottom: COLLECTION_MULTILINE_PADDING,
    paddingTop: COLLECTION_MULTILINE_PADDING,
    // Android multiline gravity defaults to centre-vertical on some OEMs.
    textAlignVertical: 'top',
  },
  inputCompact: {
    paddingVertical: 0,
  },
  inputCollection: {
    paddingVertical: 0,
  },
});
