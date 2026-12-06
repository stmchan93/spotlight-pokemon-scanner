import { useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  Button,
  CardRailTile,
  CenteredToolbar,
  colors,
  DeltaPill,
  EmptyStatePrompt,
  fontFamilies,
  GlassButtonGroup,
  glassButtonGroupControlSize,
  GlassNavBubbleGroup,
  GlassNavPill,
  GraderWordmark,
  IconButton,
  InventoryCardTile,
  LaneTag,
  ListPaginationFooter,
  CalendarEventRow,
  MetaBarRow,
  MetaCalloutCard,
  NewsRow,
  OwnedTag,
  RankBadge,
  RankedCardRow,
  PillButton,
  PricePositionBar,
  ProgressBar,
  TargetDistanceBar,
  TargetProgressRing,
  TargetStatePill,
  QuantityStepper,
  ScreenHeader,
  SearchEntryPill,
  SearchField,
  SegmentedControl,
  SectionBand,
  SectionEyebrowHeader,
  SectionHeader,
  SheetHeader,
  spacing,
  StateCard,
  SurfaceCard,
  Text,
  TextField,
  useSpotlightTheme,
  VideoTile,
} from '@spotlight/design-system';

import { ShareIos, Trash } from 'iconoir-react-native';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

type DesignSystemCatalogScreenProps = {
  onBack: () => void;
};

const colorEntries = Object.entries(colors);
const spacingEntries = Object.entries(spacing);
const fontEntries = Object.entries(fontFamilies);

export function DesignSystemCatalogScreen({
  onBack,
}: DesignSystemCatalogScreenProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding();
  const [segmentValue, setSegmentValue] = useState<'portfolio' | 'scan'>('portfolio');
  const [visibleRows, setVisibleRows] = useState(6);

  // The eleven Figma library styles first, then the non-library roles the
  // frames still draw raw (flagged for the designer in
  // docs/type-scale-migration/README.md).
  const typographySamples = useMemo(() => {
    return [
      { key: 'display', label: 'Display · Bold 29', style: theme.typography.display, sample: 'Design System' },
      { key: 'titleLarge', label: 'Title-large · Bold 23', style: theme.typography.titleLarge, sample: 'Shared Primitive' },
      { key: 'titleMedium', label: 'Title-medium · SemiBold 19', style: theme.typography.titleMedium, sample: 'Section Title' },
      { key: 'titleSmall', label: 'Title-small · SemiBold 17', style: theme.typography.titleSmall, sample: 'Heading inside a page' },
      { key: 'bodyLarge', label: 'Body-large · Regular 16', style: theme.typography.bodyLarge, sample: 'LOG IN' },
      { key: 'body', label: 'Body · Regular 14', style: theme.typography.body, sample: 'Body copy for supporting information.' },
      { key: 'bodyMedium', label: 'Body-medium · Medium 14', style: theme.typography.bodyMedium, sample: 'Button and control labels' },
      { key: 'label', label: 'Label · Medium 14', style: [theme.typography.label, { color: theme.colors.gray900 }], sample: 'Chips, group labels' },
      { key: 'caption', label: 'Caption · Regular 13', style: theme.typography.caption, sample: 'Secondary caption style.' },
      { key: 'captionMedium', label: 'Caption-medium · Medium 13', style: theme.typography.captionMedium, sample: 'Helper text with a little weight.' },
      { key: 'overline', label: 'Overline · Regular 12', style: theme.typography.overline, sample: 'META LINE · 2H AGO' },
      // Casing is a STYLE, not the string: the frames set small labels (chips,
      // section labels, tabs, condition/meta lines) in caps via textTransform,
      // while card and set names keep their own casing.
      {
        key: 'labelUppercase',
        label: 'Label · Medium 14 · uppercase (section labels)',
        style: [theme.typography.label, styles.uppercase, { color: theme.colors.gray900 }],
        sample: 'Language',
      },
      {
        key: 'captionUppercase',
        label: 'Caption · Regular 13 · uppercase (chips, meta)',
        style: [theme.typography.caption, styles.uppercase],
        sample: 'Ungraded · 193/162',
      },
      { key: 'headline', label: 'headline (raw SemiBold 16)', style: theme.typography.headline, sample: 'Post author name' },
      { key: 'bodyStrong', label: 'bodyStrong (raw SemiBold 15)', style: theme.typography.bodyStrong, sample: '$1,450.12 mover price' },
      { key: 'titleXsmall', label: 'titleXsmall (raw SemiBold 14)', style: theme.typography.titleXsmall, sample: 'WISHLIST' },
      { key: 'labelStrong', label: 'labelStrong (raw SemiBold 13)', style: [theme.typography.labelStrong, { color: theme.colors.gray900 }], sample: 'NEW POST · 12 likes' },
      { key: 'feedRowTitle', label: 'feedRowTitle (raw Bold 15)', style: [theme.typography.feedRowTitle, { color: theme.colors.gray900 }], sample: '$1,450.12' },
      { key: 'detailTitleBold', label: 'detailTitleBold (raw Bold 19)', style: theme.typography.detailTitleBold, sample: 'Event detail title' },
      { key: 'captionStrong', label: 'captionStrong (raw SemiBold 12)', style: [theme.typography.captionStrong, { color: theme.colors.gray900 }], sample: 'See the meta ›' },
      { key: 'micro', label: 'micro (SemiBold 11, tracked)', style: theme.typography.micro, sample: 'META LABEL' },
      { key: 'cardMeta', label: 'cardMeta (raw Regular 11)', style: theme.typography.cardMeta, sample: 'PokéBeach · 2h' },
      { key: 'chipLabel', label: 'chipLabel (SemiBold 11)', style: [theme.typography.chipLabel, { color: theme.colors.gray900 }], sample: '+18.4%' },
      { key: 'tag', label: 'tag (Bold 10)', style: [theme.typography.tag, { color: theme.colors.gray900 }], sample: 'RAW' },
    ];
  }, [theme]);

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: colors.gray0 }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom: bottomPadding,
            paddingHorizontal: theme.layout.pageGutter,
            paddingTop: theme.layout.pageTopInset,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader
          eyebrow="CLAUDE DESIGN"
          leftAccessory={<ChromeBackButton onPress={onBack} testID="design-system-back" />}
          subtitle="Live catalog for RN tokens and shared primitives. Use this as the visual reference surface when modifying the design system."
          title="Design System"
        />

        <SurfaceCard padding={20} radius={24}>
          <SectionHeader
            subtitle="Typography roles should be reused instead of rebuilt with local font overrides."
            title="Typography"
          />
          <View style={styles.sampleStack}>
            {typographySamples.map((sample) => (
              <View key={sample.key} style={styles.typographyRow}>
                <Text style={[theme.typography.micro, styles.typographyLabel]}>{sample.label}</Text>
                <Text style={sample.style}>{sample.sample}</Text>
              </View>
            ))}
          </View>
        </SurfaceCard>

        <SurfaceCard padding={20} radius={24}>
          <SectionHeader
            subtitle="Named tokens are easier for Claude to modify safely than repeated hard-coded values."
            title="Tokens"
          />

          <View style={styles.tokenSection}>
            <Text style={theme.typography.headline}>Colors</Text>
            <View style={styles.tokenGrid}>
              {colorEntries.map(([key, value]) => (
                <View key={key} style={styles.tokenCard}>
                  <View style={[styles.colorSwatch, { backgroundColor: value }]} />
                  <Text style={theme.typography.caption}>{key}</Text>
                  <Text style={[theme.typography.micro, styles.tokenValue]}>{value}</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={styles.tokenSection}>
            <Text style={theme.typography.headline}>Spacing</Text>
            <View style={styles.metaList}>
              {spacingEntries.map(([key, value]) => (
                <View key={key} style={styles.metaRow}>
                  <Text style={theme.typography.bodyStrong}>{key}</Text>
                  <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{value}px</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={styles.tokenSection}>
            <Text style={theme.typography.headline}>Font Families</Text>
            <View style={styles.metaList}>
              {fontEntries.map(([key, value]) => (
                <View key={key} style={styles.metaRow}>
                  <Text style={theme.typography.bodyStrong}>{key}</Text>
                  <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{value}</Text>
                </View>
              ))}
            </View>
          </View>
        </SurfaceCard>

        <SurfaceCard padding={20} radius={24}>
          <SectionHeader
            subtitle="These are the primitives Claude should prefer before patching individual screens."
            title="Primitives"
          />

          <View style={styles.primitiveStack}>
            <View style={styles.buttonRow}>
              <Button label="Primary" testID="catalog-button-primary" variant="primary" />
              <Button label="Secondary" testID="catalog-button-secondary" variant="secondary" />
              <Button label="Ghost" testID="catalog-button-ghost" variant="ghost" />
            </View>

            <View style={styles.buttonRow}>
              <Button
                label="Outline"
                labelStyleVariant="label"
                shape="rounded"
                testID="catalog-button-outline"
                variant="outline"
              />
              <Button
                label="Add Item"
                labelStyleVariant="label"
                shape="rounded"
                testID="catalog-button-accent"
                variant="accent"
              />
            </View>

            <ProgressBar testID="catalog-progress-bar" value={0.62} />
            {[0.08, 0.45, 0.92].map((fraction) => (
              <ProgressBar
                key={fraction}
                label={`${Math.round(fraction * 100)}%`}
                size="lg"
                testID={`catalog-progress-bar-labeled-${Math.round(fraction * 100)}`}
                track="accent"
                value={fraction}
              />
            ))}
            <PricePositionBar
              detail="Past 3 months range"
              highLabel="$612.00"
              lowLabel="$388.00"
              percentile={22}
              testID="catalog-price-position-bar"
            />
            <PricePositionBar label="Near its recent low" percentile={8} size="sm" testID="catalog-price-position-bar-sm" />
            {(['far', 'close', 'hit'] as const).map((state, index) => (
              <View key={state} style={{ gap: theme.spacing.xxs }}>
                <TargetStatePill
                  label={state === 'hit' ? 'At target' : state === 'close' ? 'Close' : 'Watching'}
                  state={state}
                  testID={`catalog-target-pill-${state}`}
                />
                <TargetDistanceBar fraction={[0.3, 0.8, 1][index]} state={state} testID={`catalog-target-bar-${state}`} />
                <TargetProgressRing fraction={[0.3, 0.8, 1][index]} state={state} testID={`catalog-target-ring-${state}`} />
              </View>
            ))}
            <QuantityStepper
              formatValue={(value) => `QTY: ${value}`}
              onChange={() => undefined}
              testID="catalog-quantity-stepper-tile"
              value={1}
              variant="tile"
            />

            <Button
              label="Marketplace"
              testID="catalog-button-accessory"
              trailingAccessory={<Text style={theme.typography.micro}>ICON</Text>}
              variant="secondary"
            />

            <View style={styles.iconRow}>
              <IconButton accessibilityLabel="Back sample" testID="catalog-icon-button">
                <Text style={theme.typography.titleMedium}>‹</Text>
              </IconButton>
              <PillButton label="Pill Button" selected testID="catalog-pill-button" />
              <PillButton
                label="Likes"
                leading={<Text style={theme.typography.label}>♥</Text>}
                testID="catalog-pill-button-leading"
                tone="filter"
              />
              <PillButton
                label="Likes"
                leading={<Text style={theme.typography.label}>♥</Text>}
                testID="catalog-pill-button-filled"
                tone="filled"
              />
              <IconButton
                accessibilityLabel="Filled sample"
                shape="rounded"
                testID="catalog-icon-button-filled"
                variant="filled"
              >
                <Text style={theme.typography.label}>≡</Text>
              </IconButton>
              <PillButton
                label="Scan to add"
                testID="catalog-pill-button-soft"
                tone="soft"
              />
              <PillButton label="Selling" testID="catalog-pill-button-brand" tone="brand" uppercase />
            </View>

            {/* Grader wordmarks: each mark is keyed by its own grader; unknown
                graders fall back to bold text. */}
            <View style={styles.iconRow}>
              <GraderWordmark grader="PSA" testID="catalog-grader-psa" />
              <GraderWordmark grader="CGC" testID="catalog-grader-cgc" />
              <GraderWordmark grader="BGS" testID="catalog-grader-beckett" />
              <GraderWordmark grader="TAG" testID="catalog-grader-tag" />
              <GraderWordmark grader="ACE" testID="catalog-grader-fallback" />
            </View>

            {/* Meta feed primitives (Social feed blocks + Meta/Set/News pages). */}
            <View style={styles.iconRow}>
              <LaneTag lane="raw" testID="catalog-lane-tag-raw" />
              <LaneTag lane="graded" testID="catalog-lane-tag-graded" />
              <DeltaPill changePercent={18.4} label="+18.4%" testID="catalog-delta-pill-up" />
              <DeltaPill changePercent={-4.1} label="−4.1%" testID="catalog-delta-pill-down" />
              <RankBadge rank={1} testID="catalog-rank-badge" />
            </View>
            <MetaCalloutCard
              body="4 PSA 10s and 11 raw cards in rising groups"
              highlight="+$312"
              testID="catalog-meta-callout-card"
              title="Your vintage is up +$312 this week"
            />
            <MetaBarRow
              barFraction={1}
              changeLabel="+18.4%"
              changePercent={18.4}
              label="Vintage PSA 10"
              ownedLabel="You own 4"
              sparkPoints={[100, 101, 101, 103, 104, 107, 112, 118.4]}
              testID="catalog-meta-bar-row"
              valueLabel="+$412k"
            />
            <MetaBarRow
              barFraction={0.22}
              changeLabel="−4.1%"
              changePercent={-4.1}
              label="Special Illustration Rare"
              sparkPoints={[100, 99.6, 99, 98.1, 97.2, 96.4, 95.9]}
              testID="catalog-meta-bar-row-down"
              valueLabel="−$188k"
            />
            <OwnedTag label="In your collection" testID="catalog-owned-tag" />
            <CalendarEventRow
              dayLabel="26"
              kindLabel="Release"
              kindTone="release"
              monthLabel="SEP"
              testID="catalog-calendar-event-row"
              title="Delta Reign (English)"
            />
            <CalendarEventRow
              dayLabel="30"
              kindLabel="Ban list"
              kindTone="ban_list"
              monthLabel="SEP"
              subtitle="Staples on the list tend to drop the same day"
              testID="catalog-calendar-event-row-full"
              title="One Piece ban & restriction update"
              variant="full"
            />
            <RankedCardRow
              changeLabel="+3.2%"
              changePercent={3.2}
              imageUrl={null}
              name="Charizard"
              priceLabel="$168.40"
              rank={1}
              subtitle="Celebrations · 4/102"
              testID="catalog-ranked-card-row"
            />
            <NewsRow
              imageUrl={null}
              sourceLabel="PokéBeach · 2h"
              tags={['Pokémon', 'Set reveal']}
              testID="catalog-news-row"
              title="Next English set revealed, first cards shown"
            />
            <VideoTile
              durationLabel="18:42"
              imageUrl={null}
              metaLabel="PokeRev · 212K views · 3d"
              testID="catalog-video-tile"
              title="Opening Celebrations five years later"
            />
            <CardRailTile
              accentLabel="Complete the pair"
              imageUrl={null}
              layout="feature"
              name="Latias ☆"
              priceLabel="$1,700.00"
              subtitle="Deoxys · 105/107"
              testID="catalog-card-rail-tile-feature"
            />
            <CardRailTile
              imageUrl={null}
              name="Latios ☆"
              priceLabel="$1,150.00"
              subtitle="Japanese · Clash of the Blue Sky"
              testID="catalog-card-rail-tile"
            />

            <SearchField
              placeholder="Search by name, set, or number"
              testID="catalog-search-field"
              value=""
            />

            {/* Looks like a field, behaves like a button — the top-bar entry
                point into a search screen. */}
            <SearchEntryPill
              label="Search Cards"
              onPress={() => {}}
              testID="catalog-search-entry-pill"
            />

            <TextField
              helperText="Shared form field shell"
              label="Sold Price"
              placeholder="$0.00"
              testID="catalog-text-field"
              value=""
            />

            <SegmentedControl
              items={[
                { label: 'Portfolio', value: 'portfolio' },
                { label: 'Scan', value: 'scan' },
              ]}
              onChange={setSegmentValue}
              testID="catalog-segmented-control"
              value={segmentValue}
            />

            <View style={styles.scannerSegmentWrap}>
              <SegmentedControl
                items={[
                  { label: 'RAW', value: 'portfolio' },
                  { label: 'SLABS', value: 'scan' },
                ]}
                onChange={setSegmentValue}
                size="lg"
                testID="catalog-segmented-control-inverted"
                tone="inverted"
                value={segmentValue}
              />
            </View>

            <SectionHeader
              actionLabel="View all"
              countText="(12)"
              expanded
              onActionPress={() => {}}
              onPress={() => {}}
              subtitle="Shared section header with count, action, and expansion affordance."
              title="Inventory"
            />

            <SectionEyebrowHeader
              actionLabel="View all"
              onActionPress={() => {}}
              testID="catalog-section-eyebrow"
              title="Upcoming"
            />
            <SectionBand testID="catalog-section-band" />
            <CenteredToolbar
              leading={<ChromeBackButton onPress={() => {}} />}
              subtitle="6 results"
              testID="catalog-centered-toolbar"
              title="All shows"
            />

            {/*
              One glass surface carrying two controls — the card-detail
              delete/share pair. Children are `ghost` so the pill is the only
              fill; a filled child would put a circle inside a pill.
            */}
            <GlassButtonGroup testID="catalog-glass-button-group">
              <IconButton
                accessibilityLabel="Delete"
                onPress={() => {}}
                shape="circle"
                size={glassButtonGroupControlSize}
                variant="ghost"
              >
                <Trash color={theme.colors.gray900} height={20} width={20} />
              </IconButton>
              <IconButton
                accessibilityLabel="Share"
                onPress={() => {}}
                shape="circle"
                size={glassButtonGroupControlSize}
                variant="ghost"
              >
                <ShareIos color={theme.colors.gray900} height={20} width={20} />
              </IconButton>
            </GlassButtonGroup>

            {/*
              The NAV flavour of the same 90×40 capsule — Home's trailing
              bell + `+`. Here to be eyeballed beside the one above: on a
              non-glass build both must read as ONE raised pill, and this one
              carries the `shadows.card` lift so it matches the `GlassNavBubble`
              at the other end of the bar rather than the flat `gray50` group.
            */}
            <GlassNavBubbleGroup
              items={[
                {
                  accessibilityLabel: 'Delete',
                  children: <Trash color={theme.colors.gray900} height={20} width={20} />,
                  onPress: () => {},
                  testID: 'catalog-glass-nav-bubble-group-first',
                },
                {
                  accessibilityLabel: 'Share',
                  children: <ShareIos color={theme.colors.gray900} height={20} width={20} />,
                  onPress: () => {},
                  testID: 'catalog-glass-nav-bubble-group-second',
                },
              ]}
              testID="catalog-glass-nav-bubble-group"
            />

            {/* A text action in the same frost glass (Ask Ekalight NEW CHAT). */}
            <GlassNavPill label="NEW CHAT" onPress={() => {}} testID="catalog-glass-nav-pill" />

            <StateCard
              actionLabel="Retry"
              actionTestID="catalog-state-card-action"
              message="This is the standard retry and empty-state treatment."
              onActionPress={() => {}}
              title="Search unavailable"
            />

            <EmptyStatePrompt
              actionLabel="Scan to add"
              actionTestID="catalog-empty-state-prompt-action"
              illustration={<Text style={theme.typography.display}>◎</Text>}
              message="Let’s build your collection"
              onActionPress={() => {}}
              testID="catalog-empty-state-prompt"
            />

            <SurfaceCard padding={18} radius={22} variant="field">
              <ListPaginationFooter
                canViewMore
                onBackToTop={() => setVisibleRows(6)}
                onViewMore={() => setVisibleRows((rows) => rows + 6)}
                testID="catalog-list-pagination-footer"
                viewMoreLabel={`View More (${visibleRows} shown)`}
              />
            </SurfaceCard>

            <SurfaceCard padding={18} radius={22} variant="field">
              <SheetHeader
                align="center"
                leadingAccessory={(
                  <Button
                    label="Close"
                    size="sm"
                    variant="secondary"
                  />
                )}
                rightAccessory={<View style={styles.headerSpacer} />}
                title="Import Review"
              />
            </SurfaceCard>

            {/* Card-grid tile (Figma 2489:6459): price row = 14 Bold price
                left (with the window-scoped trend — 12px arrow + signed
                percent — stacked under it), quantity (count + box icon)
                right; no day-change pill. */}
            <View style={styles.tileRow}>
              <View style={styles.tileSlot}>
                <InventoryCardTile
                  cardNumber="193/162"
                  conditionLabel="Near Mint"
                  imageUrl={null}
                  isFavorite={false}
                  kind="raw"
                  marketPrice={450.12}
                  name="Charizard ex"
                  onPress={() => {}}
                  priceLabel="$450.12"
                  quantity={4}
                  setName="Perfect Order"
                  testID="catalog-inventory-card-tile"
                  trendChangePercent={10.46}
                  variantName="Holofoil"
                />
              </View>
              {/* PSA slab tile — exercises the SlabFrame photo composite in
                  the same hosting context as the Collection grid. */}
              <View style={styles.tileSlot}>
                <InventoryCardTile
                  cardNumber="4/102"
                  conditionLabel={null}
                  gradeLabel="10"
                  graderLabel="PSA"
                  imageUrl="https://images.pokemontcg.io/base1/4_hires.png"
                  isFavorite={false}
                  kind="slab"
                  marketPrice={500.67}
                  name="Charizard"
                  onPress={() => {}}
                  priceLabel="$500.67"
                  quantity={1}
                  setName="Base"
                  testID="catalog-inventory-slab-tile"
                  trendChangePercent={-3.21}
                  variantName={null}
                />
              </View>
            </View>
          </View>
        </SurfaceCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  buttonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  colorSwatch: {
    borderCurve: 'continuous',
    borderRadius: 14,
    height: 52,
    width: '100%',
  },
  content: {
    gap: 16,
  },
  iconRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  headerSpacer: {
    width: 40,
  },
  metaList: {
    gap: 10,
  },
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  primitiveStack: {
    gap: 18,
    marginTop: 18,
  },
  safeArea: {
    flex: 1,
  },
  tileRow: {
    flexDirection: 'row',
  },
  tileSlot: {
    width: '55%',
  },
  sampleStack: {
    gap: 16,
    marginTop: 18,
  },
  scannerSegmentWrap: {
    backgroundColor: '#050505',
    borderCurve: 'continuous',
    borderRadius: 24,
    padding: 16,
  },
  tokenCard: {
    gap: 8,
    width: '48%',
  },
  tokenGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
  },
  tokenSection: {
    gap: 12,
    marginTop: 18,
  },
  tokenValue: {
    color: '#4D4F57',
  },
  typographyLabel: {
    marginBottom: 6,
  },
  typographyRow: {
    gap: 4,
  },
  uppercase: {
    textTransform: 'uppercase',
  },
});
