import { StyleSheet, View } from 'react-native';
import type { ReactNode, RefObject } from 'react';
import type { TextInput, TextInputProps } from 'react-native';
import { Check, EditPencil, Search as SearchIcon } from 'iconoir-react-native';

import { IconButton, SearchField, colors } from '@spotlight/design-system';

import { GridViewIcon, ListViewIcon } from '../../../components/view-toggle-icons';

export type CollectionViewMode = 'grid' | 'list';

type CollectionSearchRowProps = {
  query: string;
  onChangeQuery: (value: string) => void;
  viewMode?: CollectionViewMode;
  onToggleViewMode?: () => void;
  onFocus?: TextInputProps['onFocus'];
  /**
   * "Search Card" action — opens the card-catalog search dialog. Rendered as the
   * filled button to the right of the collection search input (Figma
   * 2724:1722). Replaces the old floating bottom-right catalog-search FAB.
   */
  onSearchCard?: () => void;
  /** Ref to the underlying search input so callers can focus it (e.g. the
   * top-bar search bubble that scrolls here and drops the keyboard open). */
  inputRef?: RefObject<TextInput | null>;
  /**
   * Optional element rendered at the right edge of the search row, after the
   * icon buttons (e.g. the Select / Done edit-mode toggle).
   */
  trailingAction?: ReactNode;
  /**
   * Pencil button left of the view toggle: the visible way into multi-select
   * (Apple's Photos/Files "Select"). A check while selecting. Hidden when omitted.
   */
  onToggleSelect?: () => void;
  selecting?: boolean;
  testID?: string;
};

export function CollectionSearchRow({
  query,
  onChangeQuery,
  viewMode,
  onToggleViewMode,
  onFocus,
  onSearchCard,
  inputRef,
  trailingAction,
  onToggleSelect,
  selecting = false,
  testID = 'collection-search-row',
}: CollectionSearchRowProps) {
  const showToggle = viewMode != null && onToggleViewMode != null;
  const toggleToList = viewMode === 'grid';
  const ToggleIcon = toggleToList ? ListViewIcon : GridViewIcon;
  const toggleLabel = toggleToList ? 'Switch to list view' : 'Switch to grid view';

  return (
    <View style={styles.container} testID={testID}>
      <View style={styles.row}>
        <View style={styles.searchSlot}>
          <SearchField
            ref={inputRef}
            accessibilityLabel="Search your portfolio"
            autoCorrect={false}
            autoCapitalize="none"
            clearButtonMode="while-editing"
            containerTestID={`${testID}-input`}
            onChangeText={onChangeQuery}
            onFocus={onFocus}
            // Figma 6711:5143 says "vendor or hobby"; items carry neither, so the copy names what matches.
            placeholder="Search by card, set or grade"
            returnKeyType="search"
            size="collection"
            surface="muted"
            uppercasePlaceholder
            value={query}
          />
        </View>
        {onToggleSelect ? (
          // A user deleted a whole collection one hold-menu at a time: Select was
          // only inside that menu (owner, 2026-12-07). Pencil = edit (select);
          // a check while selecting = done. Left of the view toggle.
          <IconButton
            accessibilityLabel={selecting ? 'Done selecting' : 'Select cards'}
            onPress={onToggleSelect}
            shape="rounded"
            size={40}
            testID={`${testID}-select`}
            variant="filled"
          >
            {selecting ? (
              <Check color={colors.gray900} height={18} width={18} />
            ) : (
              <EditPencil color={colors.gray900} height={16} width={16} />
            )}
          </IconButton>
        ) : null}
        {showToggle ? (
          <IconButton
            accessibilityLabel={toggleLabel}
            onPress={onToggleViewMode}
            shape="rounded"
            size={40}
            testID={`${testID}-view-toggle`}
            variant="filled"
          >
            <ToggleIcon color={colors.gray900} height={16} width={16} />
          </IconButton>
        ) : null}
        {onSearchCard ? (
          <IconButton
            accessibilityLabel="Search Cards"
            onPress={onSearchCard}
            shape="rounded"
            size={40}
            testID={`${testID}-search-card`}
            variant="filled"
          >
            <SearchIcon color={colors.gray900} height={16} width={16} />
          </IconButton>
        ) : null}
        {trailingAction ?? null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  searchSlot: {
    flex: 1,
  },
});
