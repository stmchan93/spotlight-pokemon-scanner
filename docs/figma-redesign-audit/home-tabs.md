# Figma redesign audit: Home tabs (OVERVIEW · SOCIAL · SHOW) and their VIEW ALL pages

Audited 2026-12-05 against Figma file `XRUD89H31ESUrvf9fGMtjW` (Spotlight-App). This was a read-only pass: nothing in the code was changed.

## Before you start

- **The code being compared is uncommitted work in progress.** `apps/spotlight-rn/src/features/home/**`, `lib/home-tab.ts`, `features/market/screens/trending-screen.tsx`, `(stack)/trending.tsx`, `features/social/components/feed-row-view.tsx` / `compose-post-fab.tsx` and the `ai` variant of `SearchEntryPill` are all untracked or modified in the working tree. All of this sits behind the `new_tab_layout` switch (`NEW_TAB_LAYOUT`, staging/dev only).
- **`design-map.json` points at frames that no longer exist.** The "Home" entry names `6977:7996` (overview) and `6977:9566` (events). Both now return "node not found". The replacements are **`7104:36581`** (overview) and **`7073:24819`** (the events tab, now labelled SHOW). `6977:9085` (social) still exists. Update the registry.
- **Every frame in this audit is layer-named "SEARCH".** They are Home pages and Home's VIEW ALL destinations.
- **The tab bar is not covered here.** All frames draw the new HOME · SCAN · CHAT · PROFILE glass bar (avatar on PROFILE), which is `components/tab-pager/app-tab-bar.tsx` (Figma 6977:15963) and is owned elsewhere. The bottom white gradient is tab-bar chrome too.
- **The Home tab rail now reads `OVERVIEW · SOCIAL · SHOW` in all three Home frames.** The app says EVENTS (`HOME_TABS` in `features/home/screens/home-screen.tsx`). This is a copy change. Keep the internal `events` value and the `/?tab=events` deep links.
- **The search pill gained a trailing icon.** All Home frames draw a 20pt Ekalight "flare" glyph at the right edge of the AI search pill (node `7118:45358`; it sits 10 in from the pill's right edge). `SearchEntryPill variant="ai"` (`packages/design-system/src/components/search-entry-pill.tsx`) has no trailing slot. Add a `trailing?: ReactNode` prop to the primitive and pass `EkalightAiFlare size={20}` from `apps/spotlight-rn/src/components/ekalight-ai-glyph.tsx` in `home-screen.tsx`. The design system can't import app components, so the glyph has to come in through the prop. The gradient ring, the Light 13 gray-500 label and the 20pt search glyph already match.

---

## Frame 1: `7104:36581`, Home → OVERVIEW

**Maps to:**
- `apps/spotlight-rn/src/features/home/pages/overview-page.tsx`
- `features/home/components/overview-collection-card.tsx`
- `features/portfolio/components/portfolio-balance-header.tsx`
- `features/portfolio/components/portfolio-chart-card.tsx`
- `features/catalog/components/search-section-header.tsx`
- `features/catalog/components/search-rail-tile.tsx`
- `packages/design-system/src/components/inventory-card-tile.tsx`
- `features/events/components/event-list-card.tsx` (`variant="rail"`)
- Container: `features/home/screens/home-screen.tsx`

**What it shows:**
- The search pill and bell.
- The OVERVIEW / SOCIAL / SHOW underline tabs on a white sheet with a 20pt top radius.
- A collection card on a gray-50 band:
  - "MAIN COLLECTION ⌄" label
  - $17,400.47 with an eye button
  - ▲ $3.99 (3.20%)
  - 7D / 1M / 3M / 1Y / ALL range pills
  - Area chart
  - ↗ in the corner
- TRENDING CARDS: a 2×2 grid of white tiles on gray-50, each with name, set line, condition/grade, price and a "qty + box" count.
- SEALED 1.2K: a 2×2 grid of gray-50 product tiles.
- UPCOMING SHOWS: a horizontal rail of gray-50 show cards.

The current code is structurally the same page. What's left is mostly spacing, colour and type, plus two behaviour changes.

### Changes (priority order)

1. **Collection label becomes a dropdown.** (New interaction.)
   - Where: `portfolio-balance-header.tsx` `portfolioLabel`, used via `OverviewCollectionCard`.
   - Design: "MAIN COLLECTION" in Medium 12 gray-600 (`overlineMedium`), followed by a 16pt `nav-arrow-down` (`NavArrowDown`). The pair is tappable.
   - Current: Light 12 (`overlineLight`), no chevron, not tappable.
   - Tapping should open the existing `features/portfolio/components/collection-picker-sheet.tsx` and write the selection through `setActiveCollectionID` (already exposed by `useAppServices`).
   - Add a prop so the Profile → Collection header can keep its own treatment if that frame differs.
2. **Collection band and card styling.**
   - Where: `overview-collection-card.tsx`
   - Band colour: design gray-50 (`#F7F7F7`); current `gray100`.
   - Card stroke: design 1pt gray-100 border (`borderWidths.containerRule`); current has none.
   - Padding (8) and radius (8, `radii.sm`) already match.
3. **Gap under the collection band.**
   - Where: `overview-page.tsx` `styles.sections.paddingTop`
   - Design: 16 (band ends y=454, content starts y=470). Current: `spacing.xxl` (32), commented "Figma 6977:7997: 32 under the band".
   - Use `layout.sectionGap`. The 24 between sections and 8 from header to content still match.
4. **Section header typography.** (Token-level fix: change the variant, not the call sites.)
   - Where: `SearchSectionHeader variant="section"`.
   - Title: design Bold 14 gray-900 (`titleXsmallBold`); current SemiBold 15 (`bodyStrong`).
   - VIEW ALL: design Medium 12 gray-500 (`overlineMedium`); current Medium 13 (`captionMedium`).
   - Count ("1.2K"): design Regular 13 gray-600; current `caption` in gray-500.
   - The `section` variant is also Search's landing heading (Figma 6813:16206, SemiBold 15), so changing it in place would regress Search. Add a `home` variant, or confirm with the designer that Search should move to Bold 14 as well.
5. **Section title copy.**
   - Where: `overview-page.tsx`
   - Design: "TRENDING CARDS". Current: "TRENDING THIS WEEK".
6. **Trending tile content.** (Product question.)
   - Where: `overview-page.tsx` `renderTrending` → `InventoryCardTile`.
   - Design: a condition/grade line ("PSA 10" / "NEAR MINT"), a price, and a right-aligned "N ▢" quantity using the `BoxIso` icon (as on Collection tiles). No trend %.
   - Current (trending branch): `showQualityLine={false}`, `showQuantity={false}`, and a `TrendChangeBadge` footer.
   - Trending data carries no owned quantity and no condition, so the "1 ▢ / 199 ▢" in the frame looks like mock data copied from the Collection tile. See open questions.
7. **Grid tile type scale.**
   - Where: `inventory-card-tile.tsx` `textPreset="collection"`.

   | Text | Design | Current |
   | --- | --- | --- |
   | Name | Bold 15 (`feedRowTitle`) | SemiBold 17 (`titleSmall`) |
   | Set line | Regular 13 gray-600 | matches (`caption`) |
   | Condition line | Regular 12 gray-600 (`overline`) | 13 (`caption`) |
   | Price | Bold 14 (`titleXsmallBold`) | Bold 15 (`feedRowTitle`) |
   | Quantity | Medium 14 gray-700 | matches |

   The same tile appears in Trending (`7037:20029`). Fix it in the preset, which is shared with Profile → Collection, after confirming with the designer. Otherwise add a `grid` preset.
8. **Sealed tile typography.**
   - Where: `features/catalog/components/search-rail-tile.tsx` `placement="grid"`.
   - Name: design Bold 15 gray-900 (`feedRowTitle`); current Medium 13 (`captionMedium`).
   - Price: design Medium 14 gray-900 (`bodyMedium`); current SemiBold 12 (`captionStrong`).
   - Geometry already matches: gray-50, radius 8, px 24 / py 16, 140-tall art, 16 between art and details, 8 between details.
   - Search's SEALED grid (Figma 6813:16297) uses the same tile, so confirm whether both change. If not, add a size prop.
9. **Upcoming Shows rail card.**
   - Where: `event-list-card.tsx` `variant="rail"`.
   - Radius: design 8 (two of the three cards; the third draws 12, a designer slip); current `radii.md` (12).
   - Summary gap: design 6; current `summaryRail.gap` is `spacing.xxxs` (4).
   - Card width (316), padding (8), 117×123 flyer at radius 6, Bold 14 title, Regular 12 gray-700 meta, map pin and 12 between cards already match.
10. **Chart height.** (Intentional deviation; keep.)
    - Where: `portfolio-chart-card.tsx`
    - Design: a 295pt card, 134pt chart, 16 under the pills. Current `chartHeight = 200`, commented "owner 12/1".
    - Note it in `design-map.json` so `/sync-design` doesn't flag it.
11. **Already matching:**
    - Eye button (32pt gray-100 circle, 18pt eye)
    - ▲ change row (SemiBold 14 green-400, 7pt triangle)
    - Range pills (Medium 14; selected gray-100 at radius 8; unselected radius 4)
    - ↗ 18pt top-right
    - Gray-50 / 4-gap card grid (`cardGrid` tokens)
    - Tabs sheet (white, `radii.xl` top corners, 16 top padding, `PageTabs` underline gutter-flush, Caption 13 labels)

**Effort: S–M.** Mostly styling, plus the collection dropdown and the SearchEntryPill trailing slot.

---

## Frame 2: `7037:20029`, TRENDING CARDS (VIEW ALL page)

**Maps to:**
- `apps/spotlight-rn/src/app/(stack)/trending.tsx`
- `apps/spotlight-rn/src/features/market/screens/trending-screen.tsx`
- `features/market/trending-model.ts`
- `features/market/use-trending-cards.ts`

**What it shows:**
- A pushed page with a 44pt glass back bubble on the left.
- Centred title "TRENDING CARDS" in SemiBold 15 gray-900, with "1,200 RESULTS" under it in Regular 12 gray-500 (2–4 gap).
- A 44pt glass `filter-list` bubble on the right.
- 16 below the toolbar, a full-bleed 2-up grid of the same white tiles as Overview on the gray-50 card grid (py 4, gap 4). Each tile has art, name, set line, condition/grade, price and quantity.
- No tabs, no chips, no ranks.

**Current:**
- `MetaPageHeader`: back button plus a left-aligned "TRENDING" in `titleLarge` (Bold 23).
- RISING / FALLING `PageTabs`, a row of window `PillButton`s, `GameFilterChips`, and an "Updated …" overline.
- A `FlatList` of `RankedCardRow`s with rank, thumbnail, subtitle, price and a change badge.

This is a **structural redesign**.

### Changes

1. **New shared toolbar.**
   - Pattern: glass back + centred title/subtitle + optional right glass bubble. Used by both this page and ALL SHOWS (`7073:25635`).
   - Build it as a design-system primitive, e.g. `CenteredToolbar` or a `ScreenHeader layout="centered"` variant, out of `ChromeBackButton` / `GlassNavBubble`.
   - Title role `bodyStrong` (SemiBold 15). Subtitle `overline` + gray-500.
   - It replaces `MetaPageHeader` on this screen.
2. **Body becomes the 2-up tile grid.**
   - Swap `RankedCardRow` for `InventoryCardTile artAspect="grid" textPreset="collection" bordered={false}`, laid out with the same `renderCardGrid` pattern as `overview-page.tsx`.
   - Extract that grid into a shared `CardTileGrid`, since it is now used by Overview and Trending (and likely Search CARDS results). Use a `FlatList numColumns={2}` for performance.
3. **Filters move into a sheet.**
   - The direction tabs, window chips and game chips leave the page. The right `filter-list` bubble opens a sheet holding them.
   - Reuse the Search filter sheet pattern (`search-screen.tsx`: an `IconButton` with `FilterList` and a `CountBadge` for active filters).
   - Keep the `trackTrending*Changed` analytics.
4. **Copy.**
   - Title: "TRENDING CARDS" (current "TRENDING").
   - Subtitle: "{N} RESULTS" (the `formatCompactCount` style is in `search-landing.ts`).
   - Needs a total from the API. See open questions.
5. **Tile content.** Same question as Overview item 6: there is no trend %, rank or "updated" caption, but there is a quantity.
6. **States to keep:** loading skeleton (switch to grid-shaped skeleton tiles), error and empty `StateCard`s, and pull-to-refresh. No Figma frames exist for these.

**Effort: M.** New toolbar primitive, a filter sheet, and a list-to-grid swap.

---

## Frame 3: `6977:9085`, Home → SOCIAL

**Maps to:**
- `apps/spotlight-rn/src/features/home/pages/social-page.tsx`
- `features/social/components/feed-row-view.tsx`
- `features/social/components/post-card.tsx`
- `features/social/components/news-article-row.tsx`
- `features/social/components/post-metrics-row.tsx`
- `packages/design-system/src/components/follow-button.tsx`
- Already registered in `design-map.json` as the Home "social" state.

**What it shows:** a full-bleed feed of white rows separated by 4pt gray-50 bands:
- A news "lead": source, title and a 361×191 image at radius 8, plus reactions.
- User posts: 40pt avatar; SemiBold 16 name; Regular 12 date; FOLLOW/FOLLOWING button and ⋯; Medium 14 gray-800 body; a radius-12 photo drawn at 3:4 (361×491) and once at 1:1 (361×361); reactions (20pt icons, SemiBold 13 counts, 20 between groups, share icon at the right).
- Text-only news rows: source and a title truncated with "…". One has reactions, one does not.

This page is the closest to done. It was already built against this frame (`POST_BODY_ROLE = 'label'` cites `6977:9085`).

### Changes

1. **News lead spacing.**
   - Where: `news-article-row.tsx` `cardLead.gap` and `leadBody.gap`.
   - Design: 8 between the header, image and reactions (`6977:9346`: `py-12 gap-8`). Current: `spacing.xs` (12) in both places, citing the older 6322:7598.
   - Change both to `spacing.xxs`. Vertical padding 12 already matches.
2. **Text-only news row.**
   - Where: `news-article-row.tsx`, the non-lead branch.
   - Design `6977:9402` / `6977:9440`:
     - Source: Medium 13 gray-400 (`captionMedium`, same as the lead). Current `labelStrong` (SemiBold 13).
     - Title: Medium 14 gray-900 (`label`). Current `bodyStrong` (SemiBold 15).
     - No 80pt thumbnail. Current draws an 80×80 radius-8 thumbnail when the item has an image, though in practice such items get `lead` because `feed-row-view.tsx` sets `lead={Boolean(row.news.imageUrl)}`.
     - The title is truncated: 1 line in `9402`, 2 in `9440`. Current `TITLE_MAX_LINES = 5`.
     - Gap above the reactions is 24 (matches `cardStandard.gap = spacing.lg`).
   - The older Figma 6322:7634 spec (SemiBold 15) still drives the NEWS page, so scope the change to the Home feed, or confirm with the designer that both move.
3. **Post photo aspect.** The frame draws one post at 1:1 (`6977:9422`, 361×361) beside 3:4 posts. `post-card.tsx` forces every photo into `IMAGE_ASPECT_RATIO = 3/4`. Either the design wants the media's own aspect (clamped between 1:1 and 3:4), or it is a mock inconsistency. See open questions.
4. **Compose button.** `ComposePostFab` floats over the list for signed-in users; the frame draws none. This is likely an intentional app addition (there's nowhere else to post on Home). Record it as a known deviation in `design-map.json`.
5. **Already matching:**
   - Post header row: 40 avatar, gap 8, name `headline`, date `overline` gray-600 in caps
   - FollowButton: 28 tall, 10/6 padding, radius 6, gray-200 hairline, Caption 13 gray-600; settled state gray-50 fill
   - ⋯ at 24pt, 16 gap
   - Body gray-800 Medium 14
   - Image radius 12 (`radii.md`), 16 inset, stack gap 8
   - Metrics row: 20/24 icons, `labelStrong` counts, 20 between groups, 4 within, bottom-aligned share
   - 4pt gray-50 bands

**Effort: S.**

---

## Frame 4: `7073:24819`, Home → SHOW (events tab)

**Maps to:**
- `apps/spotlight-rn/src/features/home/pages/events-page.tsx` (`HomeEventsPage`)
- `features/events/components/event-list-card.tsx`
- `features/events/components/event-flyer.tsx`
- `features/events/event-format.ts` (`eventRegion`, `formatEventDateRange`, `formatEventHours`)
- `features/events/saved-events-store.ts`

**What it shows** (white page, top to bottom):
1. An "UPCOMING" header (Medium 13, +0.39 tracking, gray-600) with "VIEW ALL" (Medium 12 gray-600).
2. A **featured show hero**:
   - 361×370 flyer at radius 8, with a "TIX ON SALE" tag top-left (gray-900 fill, white Medium 11, radius 4, padding 8/4).
   - 12 gap, then a region eyebrow ("WASHINGTON", Regular 10 gray-700).
   - Title "SPOTLIGHT SEATTLE" (Bold 19) with a 20pt **bookmark** icon at the top-right.
   - A stats strip between two hairlines: DATES / HOURS / VENDORS, labels Regular 10 gray-600, values Medium 14 gray-900, 88-wide columns 40 apart.
   - A full-width **VIEW SHOW** button: gray-900, 32 tall, radius 8, Medium 12 white.
3. 16 gap, a 4pt gray-50 band, 16 gap.
4. A list of compact rows:
   - 96×96 flyer at radius 6, 12 gap.
   - Region eyebrow (Regular 10 gray-700).
   - Title Bold 15.
   - "JAN. 30–31 | 10AM – 5PM" in Regular 13 gray-700 with a 16pt divider and 8 gaps.
   - 20pt `nav-arrow-right` on the right.
   - Rows are 96 tall, 16 apart. No location row, no tags.
5. 16 gap, a 4pt band, then a "PAST SHOWS" header with VIEW ALL.
6. A horizontal rail of past-show cards: 313 wide, flyer at aspect 361:370 and radius 8, 8 gap, then eyebrow (city), Bold 15 title and the timing line. 8 between cards.

**Current:** `HomeEventsPage` is a gray-50 page listing only upcoming shows. Each is an `EventListCard variant="list"`: white full-width row, 16/12 padding, 117×123 flyer, Bold 14 title, Regular 12 meta, map-pin location row, and TABLES / TIX ON SALE / ON SALE tags. There's no featured hero, no past shows and no section headers. Saving lives only on the detail page ("No save heart on either" in the `EventListCard` doc comment).

This is a **structural redesign**.

### Changes

1. **Page structure.** Rebuild `HomeEventsPage` as a white `ScrollView` with three sections: UPCOMING (hero + list), the band, and PAST SHOWS (rail).
   - Hero = `featured` (already on `SpotlightEvent`), otherwise the soonest upcoming show.
   - List = the remaining upcoming shows. How many before VIEW ALL? See open questions.
   - Past = `isPastEvent(event)`, newest first.
   - Use `borderWidths.sectionBand` + gray-50 for the bands. Keep `StateCard` for loading, error and empty.
2. **New `EventFeatureCard`** in `features/events/components/`:
   - Flyer via `EventFlyer` (width = page minus gutters, aspect 361/370, radius `radii.sm`).
   - Overlaid ticket tag.
   - Eyebrow from `eventRegion(event)?.label`, uppercased.
   - Title `detailTitleBold` (Bold 19).
   - Bookmark toggle.
   - Stats strip (see item 4).
   - VIEW SHOW `Button variant="dark"` (or `primary`), compact size (32 tall, Medium 12, uppercase).
3. **Bookmark save toggle.** (New interaction; reverses an earlier decision.)
   - A 20pt `Bookmark` / `BookmarkSolid` (iconoir) that toggles `toggleSavedEvent(ownerKey, id)` from `saved-events-store.ts`.
   - This reverses the documented "save from the detail page only" decision, and the detail page saves with a heart while the frame draws a bookmark. Confirm.
   - Guests: gate with `useGuestGate`. This tab is guest-visible.
4. **Stats strip.**
   - DATES: `formatEventDateRange`, uppercased.
   - HOURS: `formatEventHours`. Note the design has no spaces ("10AM-5PM"); the list rows use "10AM - 5PM".
   - VENDORS: `tableCount` with a "+" suffix ("275+").
   - Labels `captionTiny` with a gray-600 override.
   - Values `bodyMedium` (Medium 14 gray-900).
   - Hairlines `borderWidths.rule`. Line colour is not exported; assume gray-200.
5. **New compact list row.** Add `EventListCard variant="compact"`, or rework `list`:
   - 96×96 flyer, gap 12, 6 between lines.
   - Eyebrow: Regular 10 gray-700, which is `captionTiny` with a gray-700 override.
   - Title: Bold 15 (`feedRowTitle`).
   - Timing: Regular 13 gray-700 (`caption`).
   - 16pt divider (`borderWidths.containerRule`, gray-300).
   - `NavArrowRight` 20 gray-900 on the right.
   - No location row, no tags, no row background (white page).
   - Search's EVENTS results also use `variant="list"` (Figma 6813:14257), so add a variant rather than restyling `list`.
6. **New past-show rail card.** Add `EventListCard variant="poster"`, or a new `EventPosterCard`: 313 wide, flyer at aspect 361/370 and radius 8, 8 gap, then the same eyebrow/title/timing stack. Rail gap 8 with `layout.pageGutter` padding.
7. **Ticket tag restyle.**
   - Design: gray-900 fill, white Medium 11, radius 4, padding 8/4, overlaid on the flyer.
   - Current `EventTag tone="positive"`: green-100 fill, gray-900 `stepperLabel` text, padding 6/2, under the meta.
   - Add a `tone="inverse"` to `EventTag`. The existing `ON SALE <date>` "upcoming" state has no frame here; confirm whether it uses the same dark tag.
8. **Section header.**
   - Medium 13, letterSpacing 0.39 (3%), gray-600 for UPCOMING / PAST SHOWS. VIEW ALL is Medium 12 gray-600.
   - Different from Overview's Bold 14 gray-900 header, and no typography token carries letter-spacing. Add a role (e.g. `sectionEyebrow`: Medium 13 / 17 lh / +0.39) and a header variant (e.g. `SearchSectionHeader variant="eyebrow"` or a generic `SectionHeader` variant).
9. **VIEW ALL targets.** UPCOMING's VIEW ALL opens the new ALL SHOWS page (`7073:25635`). PAST SHOWS' VIEW ALL opens it with past shows selected. Today `/events` redirects back to this tab, so a new stack route is needed (Frame 5).
10. **Tab label copy:** SHOW (see "Before you start").

**Effort: L.** Three new card layouts, a bookmark interaction, a new header variant and typography role, and a past-shows section.

---

## Frame 5: `7073:25635`, ALL SHOWS (VIEW ALL page)

**Maps to:** nothing current. The closest is `features/events/screens/events-screen.tsx` (`EventsPage`: LOCATION / DATE dropdowns plus SAVED / PAST toggles, built for the old Social → EVENTS page, Figma 6771:13741). `app/(tabs)/events.tsx` only redirects to Home → events.

**What it shows:**
- The same centred toolbar as Trending: glass back, "ALL SHOWS" (SemiBold 15) over "6 RESULTS" (Regular 12 gray-500), glass `filter-list` bubble.
- "UPCOMING" label with no VIEW ALL, then the same featured hero card.
- A 4pt band.
- 5 compact rows (8 apart here vs 16 on the Home tab).
- A **SHOW MORE** secondary button: white, 1pt gray-200 border, radius 8, 32 tall, Medium 12 gray-900, full width.
- A 4pt band.
- PAST SHOWS label and the poster rail.

### Changes

1. **New stack route**, e.g. `app/(stack)/events/index.tsx` or `/shows`. Pointing `/events` here would break the old `/events` → Home redirect contract. Decide which.
2. **Screen:** the shared `CenteredToolbar` (from Frame 2), then reuse the Frame 4 sections (`EventFeatureCard`, the compact rows, the poster rail). Factor the Frame 4 body into a component that takes `limit` and `showMore` props.
3. **Filter sheet:** the `filter-list` bubble opens LOCATION and DATE (and probably SAVED / PAST). Reuse `useEventFilters`, `event-filter-sheet.tsx` and `event-filter-chips.tsx` logic inside a sheet. The chip row is not drawn on the page.
4. **SHOW MORE:** `Button variant="outline"` (or `secondary`) at compact size: 32 tall, Medium 12, uppercase. It paginates the upcoming list client-side; the events feed is small and already fully loaded by `useSpotlightEvents`.
5. **Count subtitle:** "{N} RESULTS" from the filtered count.
6. Once built, `EventsPage` / `events-screen.tsx` may become dead in the new layout. Leave it for the legacy layout.

**Effort: M**, assuming Frames 2 and 4 land first. Otherwise L.

---

## Summary

### Effort per frame

| Frame | Screen | Effort | Nature |
| --- | --- | --- | --- |
| 7104:36581 | Home → OVERVIEW | S–M | Styling/token pass, collection dropdown, pill trailing flare |
| 7037:20029 | Trending (VIEW ALL) | M | Redesign: centred toolbar, list → 2-up grid, filters into a sheet |
| 6977:9085 | Home → SOCIAL | S | News row spacing/type; photo aspect question |
| 7073:24819 | Home → SHOW | L | Redesign: hero, compact rows, past rail, bookmark |
| 7073:25635 | All Shows (VIEW ALL) | M (after 2 and 4) | New route, reuses Frame 4 parts |

### New components needed

- **`CenteredToolbar`** (design system): glass back + centred title/subtitle + optional right glass bubble. Used by Trending and All Shows; a candidate for other pushed pages.
- **`trailing` slot on `SearchEntryPill`**, for the AI flare.
- **`CardTileGrid`** (app or design system): full-bleed 2-up `InventoryCardTile` grid on `cardGrid` tokens. Today it's inline in `overview-page.tsx`; reuse it in Trending.
- **`EventFeatureCard`**: hero flyer, ticket tag, eyebrow, bookmark, stats strip, VIEW SHOW.
- **`EventListCard` variants**: `compact` (96pt row with chevron) and `poster` (313-wide past-show card).
- **`EventTag tone="inverse"`**: dark tag on the flyer.
- **A section-header variant for Home** (`SearchSectionHeader` `home`/`eyebrow`, or extend the design-system `SectionHeader`).
- **A filter sheet for Trending**, reusing the Search filter-sheet pattern.

### Token changes

- **New typography role** `sectionEyebrow`: Medium 13, line height 17, letterSpacing 0.39 (3%). No current role carries tracking.
- **`InventoryCardTile` `collection` preset** (if confirmed as the new tile spec): name `titleSmall` → `feedRowTitle` (Bold 15), condition line `caption` → `overline` (12), price `feedRowTitle` → `titleXsmallBold` (Bold 14). This touches Profile → Collection, so confirm first; the alternative is a `grid` preset.
- **`SearchRailTile` grid typography**: name → `feedRowTitle`, price → `bodyMedium`. This is a primitive-level change shared with Search's SEALED grid.
- **No colour, spacing or radius token is missing.** Every value maps to an existing token: gray-50/100/200/300/400/500/600/700/900, `spacing.xxxs`–`lg`, `radii.xs`/`sm`/`md`/`xl`, and `borderWidths.rule` / `containerRule` / `sectionBand`. The 6pt gaps (event summary) and 6pt flyer radius are existing literals in `event-list-card.tsx` and stay as named constants.

### Open questions for the owner

1. **Trending tiles:** the frames show a condition line and an owned-quantity "N ▢", and no trend %. Should trending tiles drop the `TrendChangeBadge`, which is what makes them *trending*? Is the quantity real (how many of this card you own) or mock data copied from Collection?
2. **"1,200 RESULTS" on Trending:** the trending endpoint returns a capped list (`TRENDING_LIST_LIMIT`) with no total. Should the backend add a total, show the list length, or hide the subtitle?
3. **Where the RISING/FALLING and 7D/30D/game filters go:** confirm they move into the filter-list sheet, with defaults RISING / 7D / Pokémon.
4. **Tile type scale:** Home draws grid tiles as Bold 15 name / Regular 12 condition / Bold 14 price, while the Collection preset is SemiBold 17 / 13 / Bold 15. Is this a new app-wide tile spec (update the preset, and Profile → Collection with it) or Home-only?
5. **Section headers:** Overview uses Bold 14 gray-900 and SHOW uses Medium 13 tracked gray-600, both for "VIEW ALL" sections. Intentionally different? Should Search's landing headers (SemiBold 15) converge on either?
6. **Collection dropdown on Overview:** switch the active collection in place (which also changes Profile → Collection), or open Profile → Collection?
7. **Bookmark on the show hero:** this reverses "save a show only from its detail page", and the detail page uses a heart. Switch the detail page to a bookmark too? Guests tap it → sign-in?
8. **How many upcoming rows on the SHOW tab** before VIEW ALL (the frame draws hero + 3)? On ALL SHOWS, how many before SHOW MORE (the frame draws 5)? Row spacing is 16 on Home and 8 on All Shows; which is right?
9. **Hero selection:** the `featured` flag, or the soonest upcoming show? What if two are featured?
10. **Eyebrow content:** upcoming rows show the state ("TEXAS", from `eventRegion`), past cards show the city ("SEATTLE"). Intentional? Cities outside the `REGION_LABELS` map fall back to the 2-letter code.
11. **VENDORS "275+":** is this `tableCount` with a "+" suffix, or a separate vendor count the backend doesn't have?
12. **The "ON SALE <date>" and TABLES tags** from the current list rows have no place in the new frames. Drop them?
13. **`/events` route:** should old `/events` links open the new ALL SHOWS page or keep landing on Home → SHOW?
14. **Social post photos:** natural aspect (one post draws 1:1) or always 3:4?
15. **Home → SOCIAL text news rows:** title 1–2 lines and with or without reactions (the frame draws both)? Should the NEWS page adopt the same Medium 13/14 type?
16. **Known deviations to record in `design-map.json`:** the taller chart (200 vs 134, owner 12/1), the compose FAB on SOCIAL, and the replacement node ids (7104:36581, 7073:24819, plus new entries for 7037:20029 and 7073:25635).
