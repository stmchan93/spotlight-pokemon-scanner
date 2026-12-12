import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  RARITY_BUCKET_LABELS,
  RARITY_FILTER_BUCKETS,
  gameDisplayName,
  type CardGame,
  type CatalogConditionMode,
  type CatalogRawCondition,
  type CatalogSearchGrade,
  type CatalogSearchGrader,
  type CatalogSearchLanguage,
} from '@spotlight/api-client';
import {
  Button,
  Checkbox,
  PillButton,
  SegmentedControl,
  Text,
  TextField,
  borderWidths,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  CONDITION_LABELS,
  DEFAULT_SEARCH_FILTERS,
  GRADERS,
  GRADES,
  LANGUAGE_LABELS,
  RAW_CONDITIONS,
  SORT_OPTIONS,
  gradeLabel,
  normalizeSearchFilters,
  searchFiltersEqual,
  type SearchFilters,
} from '@/features/catalog/search-filters';
import { InsightsBottomSheet } from '@/features/insights/components/insights-bottom-sheet';

export type { SearchFilters } from '@/features/catalog/search-filters';

const CONDITION_MODES: readonly { label: string; value: CatalogConditionMode }[] = [
  { label: 'ALL', value: 'all' },
  { label: 'UNGRADED', value: 'ungraded' },
  { label: 'GRADED', value: 'graded' },
];

// Figma 6808:13146: two chips; none selected = every language.
const LANGUAGES: readonly CatalogSearchLanguage[] = ['en', 'ja'];

const CHECKBOX_SIZE = 20;
// Checkbox → label gap (Figma 6808:13370); not on the spacing scale.
const CHECK_LABEL_GAP = 6;
// Grade chips are a fixed 44 wide so 9.5 and 8 line up (Figma 6808:13377).
const GRADE_CHIP_WIDTH = 44;
// Room above the sheet's scroll area for the status bar, grab handle, header and CONFIRM.
const SHEET_CHROME_HEIGHT = 200;

type CatalogSearchFilterSheetProps = {
  visible: boolean;
  /** The applied filters: the draft resets to them each time the sheet opens. */
  active: SearchFilters;
  games: readonly CardGame[];
  onApply: (filters: SearchFilters) => void;
  onClose: () => void;
  testID?: string;
};

/** "$1,255" typed or pasted → 1255; blank or junk → null. */
function parsePrice(text: string): number | null {
  const cleaned = text.replace(/[^0-9.]/g, '');
  if (!cleaned) {
    return null;
  }
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? value : null;
}

function priceText(value: number | null): string {
  return value == null ? '' : String(value);
}

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/**
 * Search's filter sheet (Figma 6813:15189): CANCEL · FILTER · RESET, then SORT
 * BY, CATEGORY (games, then the rarity row), LANGUAGE, CONDITION and PRICE, committed
 * by CONFIRM. Everything edits a draft: CANCEL and the backdrop discard it,
 * RESET clears it, CONFIRM applies it.
 */
export function CatalogSearchFilterSheet({
  visible,
  active,
  games,
  onApply,
  onClose,
  testID = 'search-filter-sheet',
}: CatalogSearchFilterSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [draft, setDraft] = useState<SearchFilters>(active);
  const [minText, setMinText] = useState(priceText(active.priceMin));
  const [maxText, setMaxText] = useState(priceText(active.priceMax));

  useEffect(() => {
    if (visible) {
      setDraft(active);
      setMinText(priceText(active.priceMin));
      setMaxText(priceText(active.priceMax));
    }
  }, [active, visible]);

  const draftFilters: SearchFilters = { ...draft, priceMax: parsePrice(maxText), priceMin: parsePrice(minText) };
  const unchanged = searchFiltersEqual(draftFilters, active);

  const update = (patch: Partial<SearchFilters>) => setDraft((current) => ({ ...current, ...patch }));
  const reset = () => {
    setDraft(DEFAULT_SEARCH_FILTERS);
    setMinText('');
    setMaxText('');
  };

  const checkedGraders = GRADERS.filter((grader) => draft.grades[grader] != null);
  const toggleGrader = (grader: CatalogSearchGrader) =>
    setDraft((current) => {
      const next = { ...current.grades };
      if (next[grader]) {
        delete next[grader];
      } else {
        next[grader] = [];
      }
      return { ...current, grades: next };
    });
  const toggleGrade = (grader: CatalogSearchGrader, grade: CatalogSearchGrade) =>
    setDraft((current) => ({
      ...current,
      grades: { ...current.grades, [grader]: toggle(current.grades[grader] ?? [], grade) },
    }));
  const allGradersChecked = checkedGraders.length === GRADERS.length;
  const selectAllGraders = () =>
    setDraft((current) => {
      if (allGradersChecked) {
        return { ...current, grades: {} };
      }
      const next = { ...current.grades };
      GRADERS.forEach((grader) => {
        next[grader] = next[grader] ?? [];
      });
      return { ...current, grades: next };
    });
  const allConditionsChecked = draft.conditions.length === RAW_CONDITIONS.length;

  // Figma "Caption-medium" section titles.
  const labelStyle = [theme.typography.captionMedium, { color: theme.colors.gray900 }];

  const renderCheckRow = (key: string, label: string, checked: boolean, onPress: () => void) => (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      key={key}
      onPress={onPress}
      style={({ pressed }) => [styles.checkRow, { opacity: pressed ? 0.7 : 1 }]}
      testID={`${testID}-${key}`}
    >
      <Checkbox checked={checked} size={CHECKBOX_SIZE} variant="dark" />
      <Text style={[theme.typography.caption, { color: theme.colors.gray700 }]}>{label}</Text>
    </Pressable>
  );

  // Option chips: Regular 12 on a ~29pt chip; the grade chips keep Caption 13 on the same xs shell (Figma 6808:13377, 30pt).
  const chip = (key: string, label: string, selected: boolean, onPress: () => void, minWidth?: number) => (
    <PillButton
      key={key}
      label={label}
      labelRole={minWidth ? 'caption' : 'overline'}
      minWidth={minWidth}
      onPress={onPress}
      selected={selected}
      size="xs"
      testID={`${testID}-${key}`}
      tone="secondary"
      uppercase
    />
  );

  const group = (title: string, children: ReactNode, gap: number = spacing.xxs) => (
    <View style={[styles.group, { gap }]}>
      <Text style={labelStyle}>{title}</Text>
      {children}
    </View>
  );

  return (
    <InsightsBottomSheet
      header={
        <View style={styles.headerRow}>
          <Pressable
            accessibilityLabel="Cancel"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onClose}
            style={styles.headerActionLeading}
            testID={`${testID}-cancel`}
          >
            <Text style={[theme.typography.labelStrong, { color: theme.colors.gray600 }]}>CANCEL</Text>
          </Pressable>
          <Text style={[theme.typography.labelStrong, styles.title, { color: theme.colors.gray900 }]}>FILTER</Text>
          <Pressable
            accessibilityLabel="Reset filters"
            accessibilityRole="button"
            hitSlop={8}
            onPress={reset}
            style={styles.headerActionTrailing}
            testID={`${testID}-reset`}
          >
            <Text style={[theme.typography.labelStrong, { color: theme.colors.gray600 }]}>RESET</Text>
          </Pressable>
        </View>
      }
      onClose={onClose}
      testID={testID}
      visible={visible}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={{ maxHeight: windowHeight - insets.top - SHEET_CHROME_HEIGHT }}
        testID={`${testID}-scroll`}
      >
        {group(
          'SORT BY',
          <View style={styles.chips}>
            {SORT_OPTIONS.map((option) =>
              chip(`sort-${option.value}`, option.label, draft.sort === option.value, () =>
                update({ sort: draft.sort === option.value ? 'relevance' : option.value }),
              ),
            )}
          </View>,
        )}
        {group(
          'CATEGORY',
          <>
            <View style={styles.chips}>
              {games.map((game) =>
                chip(`game-${game}`, gameDisplayName(game), draft.games.includes(game), () =>
                  update({ games: toggle(draft.games, game) }),
                ),
              )}
            </View>
            <View style={styles.chips} testID={`${testID}-rarity`}>
              {RARITY_FILTER_BUCKETS.map((bucket) =>
                chip(`rarity-chip-${bucket}`, RARITY_BUCKET_LABELS[bucket], draft.rarity === bucket, () =>
                  update({ rarity: draft.rarity === bucket ? null : bucket }),
                ),
              )}
            </View>
          </>,
        )}
        {group(
          'LANGUAGE',
          <View style={styles.chips} testID={`${testID}-language`}>
            {LANGUAGES.map((language) =>
              chip(`language-${language}`, LANGUAGE_LABELS[language], draft.language === language, () =>
                update({ language: draft.language === language ? null : language }),
              ),
            )}
          </View>,
        )}
        {group(
          'CONDITION',
          <>
            <SegmentedControl
              items={CONDITION_MODES}
              onChange={(condition) => update({ condition })}
              size="sm"
              testID={`${testID}-condition`}
              tone="muted"
              value={draft.condition}
            />
            {draft.condition === 'ungraded' ? (
              <View style={[styles.checklist, styles.conditionList]} testID={`${testID}-conditions`}>
                {renderCheckRow('condition-select-all', 'SELECT ALL', allConditionsChecked, () =>
                  update({ conditions: allConditionsChecked ? [] : [...RAW_CONDITIONS] }),
                )}
                {RAW_CONDITIONS.map((condition: CatalogRawCondition) =>
                  renderCheckRow(`condition-${condition}`, CONDITION_LABELS[condition], draft.conditions.includes(condition), () =>
                    update({ conditions: toggle(draft.conditions, condition) }),
                  ),
                )}
              </View>
            ) : null}
            {draft.condition === 'graded' ? (
              <View style={[styles.checklist, styles.conditionList]} testID={`${testID}-graders`}>
                {renderCheckRow('grader-select-all', 'SELECT ALL', allGradersChecked, selectAllGraders)}
                {GRADERS.map((grader) => {
                  const picked = draft.grades[grader];
                  return (
                    <View key={grader} style={styles.checklist}>
                      {renderCheckRow(`grader-${grader}`, grader, picked != null, () => toggleGrader(grader))}
                      {picked ? (
                        <View style={[styles.chips, styles.gradeChips]} testID={`${testID}-grades-${grader}`}>
                          {GRADES.map((grade) =>
                            chip(`grade-${grader}-${grade}`, gradeLabel(grade), picked.includes(grade), () =>
                              toggleGrade(grader, grade), GRADE_CHIP_WIDTH),
                          )}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>,
        )}
        {group(
          'PRICE',
          <View style={styles.priceRow}>
            <View style={styles.priceField}>
              <TextField
                accessibilityLabel="Minimum price"
                containerStyle={styles.priceInput}
                keyboardType="decimal-pad"
                label="MIN"
                labelTone="muted"
                onChangeText={(value) => setMinText(value.replace(/[^0-9.]/g, ''))}
                placeholder="$0"
                placeholderTextColor={theme.colors.gray400}
                testID={`${testID}-price-min`}
                value={minText ? `$${minText}` : ''}
                variant="underline"
              />
            </View>
            <View style={[styles.priceDash, { backgroundColor: theme.colors.gray700 }]} />
            <View style={styles.priceField}>
              <TextField
                accessibilityLabel="Maximum price"
                containerStyle={styles.priceInput}
                keyboardType="decimal-pad"
                label="MAX"
                labelTone="muted"
                onChangeText={(value) => setMaxText(value.replace(/[^0-9.]/g, ''))}
                placeholder="ANY"
                placeholderTextColor={theme.colors.gray400}
                testID={`${testID}-price-max`}
                value={maxText ? `$${maxText}` : ''}
                variant="underline"
              />
            </View>
          </View>,
          spacing.sm,
        )}
      </ScrollView>
      <View style={styles.footer}>
        <Button
          disabled={unchanged}
          label="CONFIRM"
          onPress={() => onApply(normalizeSearchFilters(draftFilters))}
          shape="rounded"
          size="xs"
          testID={`${testID}-confirm`}
          variant="dark"
        />
      </View>
    </InsightsBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.xxxl,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.xxl,
  },
  checkRow: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: CHECK_LABEL_GAP,
  },
  checklist: {
    gap: spacing.sm,
  },
  // 8 group gap + 8: the checklist sits 16 under the segmented control.
  conditionList: {
    marginTop: spacing.xxs,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  footer: {
    paddingHorizontal: layout.pageGutter,
  },
  gradeChips: {
    paddingBottom: spacing.xxs,
    paddingLeft: CHECKBOX_SIZE + CHECK_LABEL_GAP,
  },
  group: {
    gap: spacing.xxs,
  },
  headerActionLeading: {
    alignItems: 'flex-start',
    minWidth: 56,
  },
  headerActionTrailing: {
    alignItems: 'flex-end',
    minWidth: 56,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingHorizontal: layout.pageGutter,
  },
  priceDash: {
    height: borderWidths.containerRule,
    width: spacing.xs,
  },
  priceField: {
    flex: 1,
  },
  priceInput: {
    minHeight: spacing.lg,
  },
  priceRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
});
