import { forwardRef } from 'react';
import { StyleSheet, type TextInput, View } from 'react-native';

import { Text, TextField, colors, textStyles } from '@spotlight/design-system';

/** Mirrors the backend cap so the field can't accept a name the server truncates. */
export const COLLECTION_NAME_MAX_LENGTH = 60;

/** A typed name is creatable once it has any non-space character. */
export function isCreatableCollectionName(name: string) {
  return name.trim().length > 0;
}

type CollectionNameFormProps = {
  value: string;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  error?: string | null;
  /** In-box "NAME" eyebrow once text is typed (Figma 7096:34040). */
  floatingLabel?: string;
  testID: string;
};

/**
 * The naming step shared by the Collection picker and the card page's ADD TO
 * sheet: one underline field plus the inline error.
 */
export const CollectionNameForm = forwardRef<TextInput, CollectionNameFormProps>(
  function CollectionNameForm({ value, onChangeText, onSubmit, error, floatingLabel, testID }, ref) {
    return (
      <View style={styles.form}>
        <TextField
          autoCapitalize="words"
          autoCorrect={false}
          containerStyle={styles.field}
          floatingLabel={floatingLabel}
          maxLength={COLLECTION_NAME_MAX_LENGTH}
          onChangeText={onChangeText}
          onSubmitEditing={onSubmit}
          placeholder="Enter Collection Name"
          // Figma 7096:32574: placeholder and rule both gray/500.
          placeholderTextColor={colors.gray500}
          ref={ref}
          returnKeyType="done"
          testID={`${testID}-name-input`}
          value={value}
          variant="underline"
        />
        {error ? (
          <Text style={styles.error} testID={`${testID}-error`}>
            {error}
          </Text>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  error: {
    ...textStyles.caption,
    color: colors.red500,
  },
  field: {
    borderColor: colors.gray500,
  },
  form: {
    gap: 8,
    paddingHorizontal: 16,
    // Roomier than a list: the input gets the whole surface (Figma 3357:9430).
    paddingBottom: 24,
  },
});
