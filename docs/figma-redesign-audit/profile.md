# Figma redesign audit: PROFILE tab (frames layer-named "HOME")

Audited 2026-12-05. Read-only: nothing in the code was changed.
Figma file `XRUD89H31ESUrvf9fGMtjW` (Spotlight-App). Both frames are 393 wide and the PROFILE tab is selected in the bottom bar. The layer name "HOME" is wrong: these frames are the new tab layout's **PROFILE** tab, not Home (`design-map.json` "Home" = 6977:7996, a different screen).

## Plain-English summary

- **7104:36196 (COLLECTION tab)** is very close to what ships now. The changes are small: the collection picker (name + chevron) moves up into the label above the balance, the separate "MAIN COLLECTION ▾ / TOTAL" line above the search goes away, the search placeholder gets shorter, and two tab labels change ("MASTERSET", "SHOW"). A few spacing values are 4-8pt off.
- **7085:28416 (SHOW tab)** is a real redesign. Today this tab ("EVENTS") is a flat list of the shows you saved, with a "No saved shows" empty state. The design adds a featured UPCOMING hero card (big flyer, TIX ON SALE tag, bookmark, DATES/HOURS/VENDORS stats, VIEW SHOW button), compact rows for the next shows, a FIND MORE SHOWS link, and a horizontal PAST SHOWS rail. Two or three new components are needed. The data already exists (`status: 'past'`, `eventRegion`, `tableCount`, saved-events store).

## How the screen maps to code

The PROFILE tab (new tab layout, `NEW_TAB_LAYOUT`) renders:

- Route: `apps/spotlight-rn/src/app/(tabs)/profile.tsx` → `apps/spotlight-rn/src/features/home/screens/own-profile-screen.tsx` → `PortfolioScreen`
- Screen: `apps/spotlight-rn/src/features/portfolio/screens/portfolio-screen.tsx` (tabs: `NEW_LAYOUT_PROFILE_TABS`, toolbar: `NewLayoutProfileHomeHeader`, pinned chrome: `pagerHeader` / `pagerTabBar`, collection chrome: `collectionChrome`)
- Toolbar: `apps/spotlight-rn/src/components/home-header.tsx` (`trailing.kind === 'profile'` + `notifications` → menu bubble left, badged bell right)
- Cover/identity: `apps/spotlight-rn/src/features/profile/components/profile-header.tsx`
- Balance: `apps/spotlight-rn/src/features/portfolio/components/portfolio-balance-header.tsx`
- Chart + range pills: `apps/spotlight-rn/src/features/portfolio/components/portfolio-chart-card.tsx`
- Search row: `apps/spotlight-rn/src/features/portfolio/components/collection-search-row.tsx`
- Filter chips: `apps/spotlight-rn/src/features/portfolio/components/collection-filter-chip-row.tsx` (→ `src/components/filter-chip-row.tsx` → `PillButton`)
- Grid tiles: `apps/spotlight-rn/src/features/portfolio/components/collection-masonry-grid.tsx` + `packages/design-system/src/components/inventory-card-tile.tsx`
- Tabs: `packages/design-system/src/components/page-tabs.tsx` (underline, `gutter-flush`, caption labels)
- SHOW/EVENTS tab body: `apps/spotlight-rn/src/features/portfolio/components/saved-events-page.tsx` (uses `features/events/components/event-list-card.tsx`)

`design-map.json` has no entry for these two node ids. The nearest entry is "Portfolio" (6642:5964). That frame no longer renders the profile (its screenshot now shows only the AI pill and gear on an empty gray page), so it should be marked superseded.

---

## Frame 1 — 7104:36196 (PROFILE → COLLECTION tab)

**What it shows:** dark cover with the menu bubble (left) and bell bubble (right). Then a 82pt avatar (wabisabi logo), handle "Wabi-SabiCollectibles" in Title-medium with a verified badge, a link row (blue100, Label), "2 FOLLOWERS · 2 FOLLOWING · 2 FAME" (Label, white), and the uppercase Light-13 bio placeholder. Below that, a white sheet (top radius 20) at y296 with underline tabs COLLECTION · POST · MASTERSET · SHOW. Then the eyebrow "MAIN COLLECTION ▾", balance `$17,400.47` (Display) with a 32pt eye toggle, and the delta `▲ $3.99 (3.20%)`. Then range pills 7D/1M/3M/1Y/ALL, a full-bleed purple chart, a search field ("SEARCH") with a 40pt view-toggle, and chips ALL · WATCHLIST · A-Z · PRICE↑ · DATE↓ · UNGRADED · GRADED. Last is the 2-column card grid on gray50 with 4pt gaps (Bold-15 name, Caption set line, Overline condition, Bold-14 price, qty + box-iso).

### Already matching (no work)
- Toolbar layout: menu left and badged bell right in the new layout (`NewLayoutProfileHomeHeader`). Both are 44pt bubbles at the 16 gutter.
- Avatar slot: 82pt at y128 (`HOME_AVATAR_TOP = 69` under a 59pt status bar). Handle in `titleMedium` white, `VerifiedSeal` 20, link row with `Link` 20 in `label` blue100, gap 4.
- Stats row: `label` white, gap 16, 12 below the identity row. Bio placeholder: `labelLight` (Light 13, uppercase), 8 below the stats.
- No display-name line (`showDisplayName={false}`).
- Tabs: `PageTabs` underline, caption labels (Caption-medium selected gray900 / Caption gray600), 2pt gray900 underline, 0.5 gray300 rule, sheet radius 20 (`radii.sheet`), 16 above the labels.
- 24 from the tabs to the balance (`TABS_TO_BALANCE_GAP`).
- Balance value `textStyles.display` (Bold 29), eye `IconButton` 32 circle filled (gray100) with 18 glyph, gap 8. Delta SemiBold 14 (`titleXsmall`) in green400 with the 7pt triangle.
- Range pills: 7D/1M/3M/1Y/ALL, left on the gutter, gap 8, px12/py4, `label` gray700, selected gray100 bg + radius 8 + gray900.
- Search field: gray100, h40, radius 8, Light 13 placeholder. The 40pt rounded filled view-toggle with a 16 glyph matches.
- Chips: `PillButton` h32, px16, radius 8. Active is gray900 with white text, inactive is white with a gray200 stroke, Caption 13. The new-layout `watchlistChip` already swaps in WATCHLIST, and the order matches.
- Grid: `cardGrid` gray50, 4 gap, white tiles, 4pt inner-edge radii, 136 art height, p16, gap 12, name→meta gap 4, qty `label` gray700 + `BoxIso` 16.
- Bottom tab bar HOME · SCAN · CHAT · PROFILE with the avatar on PROFILE (`app-tab-bar.tsx`, out of scope).

### Change list (priority order)

| # | What | Where | Figma | Current |
|---|------|-------|-------|---------|
| 1 | **The collection picker moves into the balance eyebrow.** The eyebrow becomes tappable ("MAIN COLLECTION" + 16pt `NavArrowDown`, gap 0) and opens the collection picker (`handleOpenCollectionPicker`). | `portfolio-balance-header.tsx` (new `onPressLabel` prop + chevron); `portfolio-screen.tsx` passes the handler | Medium 12 gray600 + 16 chevron (7104:36874) | `overlineLight` (Light 12) gray600, no chevron, not tappable |
| 2 | **Remove the summary row above the search** (collection name ▾ on the left, "TOTAL: $…" on the right). The design has the search row directly under the chart, so 361 = 345 + 16. | `collection-search-row.tsx` `summaryRow` (gate with a prop such as `showSummary={false}`); `portfolio-screen.tsx` stops passing `collectionName`/`totalValueLabel` here | absent | rendered (Caption gray900 + 24pt chevron + TOTAL) |
| 3 | **Eyebrow role:** `overlineLight` → `overlineMedium` (Medium 12). This is a call-site re-role, not a token change, because `overlineMedium` already equals Medium 12. | `portfolio-balance-header.tsx` `styles.portfolioLabel` | Medium 12 | Light 12 |
| 4 | **Tab labels**: `Master Set` → `MASTERSET`? and `Events` → `SHOW`. Keep the internal values (`masterset`, `events`) so `/profile?tab=` deep links don't break. | `portfolio-screen.tsx` `NEW_LAYOUT_PROFILE_TABS` | COLLECTION · POST · MASTERSET · SHOW | COLLECTION · POST · MASTER SET · EVENTS |
| 5 | **Bio → sheet gap.** Figma has the bio ending at y280 and the sheet at y296 (16). The header pads `PROFILE_SHEET_OVERLAP + CONTENT_BOTTOM_GAP(24)` → about 24 visible, so the sheet sits about 8pt low (the Events notes already mention "~8pt above Figma 304"). Check other users of `ProfileHeader` (public profile) before changing the shared constant. | `profile-header.tsx` `CONTENT_BOTTOM_GAP` | 16 | 24 |
| 6 | **Eyebrow → value spacing.** Figma uses one column with gap 4 (eyebrow / value / delta). | `portfolio-balance-header.tsx` `topGroup.gap` | 4 | 2 |
| 7 | **Chart → search gap.** Figma's plot ends at 345 and the search starts at 361 (16). Currently `chartWrap.marginBottom: 8` + chrome `gap: 16` = 24. | `portfolio-screen.tsx` `styles.chartWrap` | 16 | 24 |
| 8 | **Search placeholder.** Figma says "SEARCH". The design-map says the placeholder copy is a deliberate deviation, but the shipped copy is now "Search by card, set or grade", not the "Search your portfolio" the note quotes. The owner needs to choose. | `collection-search-row.tsx` `placeholder` | `SEARCH` | `Search by card, set or grade` |
| 9 | **Avatar edit badge.** The frame draws no pencil badge on the avatar. Code shows one in the new layout (`showAvatarEditBadge={newTabLayout}`). Probably intentional (an owner choice for discoverability). Confirm before removing it. | `portfolio-screen.tsx` → `ProfileHeader` | none | 24pt white badge + pencil |
| 10 | **Grading actions block** (`GradingCollectionActions`) sits between the chart and the search for signed-in users. It is not in the frame. Keep it as a product feature beyond the frame, or confirm placement with the designer. | `portfolio-screen.tsx` `gradingActionsWrap` | absent | rendered |
| 11 | **Toolbar bubble material:** verify in the simulator. Figma's bubble fill is a darker glass (0.25 black + `rgba(68,68,68,.6)` plus-lighter + 0.2 luminosity), and the code uses `material="frost"`, `surface="onLight"`. The screenshot reads as a light translucent gray with dark glyphs, so this probably already matches. | `home-header.tsx` `GlassNavBubble` / `BadgedBubble` | glass, dark-ish over the cover | frost |

### Deliberate deviations to leave alone (already recorded in design-map)
- Chart plot is 200 tall vs Figma 134 ("Taller than Figma … owner, 12/1" in `portfolio-chart-card.tsx`).
- Sort arrows: down = highest/newest first (Figma draws PRICE ↑).

**Effort: S** (copy, two role/spacing tweaks, one prop to move the picker, one row removed).

---

## Frame 2 — 7085:28416 (PROFILE → SHOW tab)

**What it shows:** the same cover, identity, and tabs as frame 1, with SHOW selected. The sheet body:

1. **Section header "UPCOMING" / "VIEW ALL"** (7085:28469). Title Medium 13 with tracking 0.39 (3%) in gray600. VIEW ALL Medium 12 gray600. Bottom-aligned, 24 below the tab rule.
2. **Featured show hero** (7085:28472), column gap 12:
   - Flyer 361×370, radius 8, cover-fit. **"TIX ON SALE" tag** at 8/8 inside the flyer: gray900 bg, radius 4, px8/py4, Medium 11 white.
   - Region "WASHINGTON" (Regular 10 gray700), 6 above the title "SPOTLIGHT SEATTLE" (Bold 19 gray900). **Bookmark** icon 20 at the top-right of the summary.
   - A rule, then three 88-wide columns with gap 40: label Regular 10 gray600 (DATES / HOURS / VENDORS) over value Medium 14 gray900 (DEC. 12-13 / 10AM-5PM / 275+), gap 4. Then a closing rule. Rules sit 6 from the stats.
   - **Primary button "VIEW SHOW"**: full width, h32, radius 8, gray900, Medium 12 white.
3. 16 below the hero, a **4pt gray50 band** (7085:28528), then 16 more to the list.
4. **Compact upcoming rows** (7085:28497), gap 8, three shown. Thumbnail 96×96 radius 6, then gap 12 to a column with gap 6: region Regular 10 gray700, title Bold 15 gray900, timing "JAN. 30-31 | 10AM - 5PM" Caption 13 gray600 with a 16-tall vertical divider (gap 8). `nav-arrow-right` 20 at the right, vertically centred. No tags and no map pin.
5. **"FIND MORE SHOWS" row** (7085:28553). 0.5 rule, then 16 below it a 42pt square button (white, 1pt gray200 stroke, radius 8, `Plus` 20), gap 12, title Bold 15 gray900 over subtitle "SEE WHAT'S UPCOMING" Regular 12 gray600 (gap 6). Chevron 20 at the right.
6. A 4pt gray50 band (y1046), then **"PAST SHOWS" / "VIEW ALL"** header (same spec as item 1).
7. **Past shows rail** (7085:28534): horizontal, gap 8, cards 313 wide. Flyer aspect 361/370, radius 8. Region 10 gray700, title Bold 15 gray900, timing Caption 13 **gray700** (row 4 uses gray600). The next card peeks in at the right edge.

**Maps to:** the `events` profile tab → `SavedEventsPage` (`saved-events-page.tsx`). Today that page is a vertical list of the shows you saved, each a full `EventListCard` (117×123 flyer, Bold 14 title, Overline meta, map pin + city, TABLES / TIX ON SALE tags). It has no hero, no past section, no find-more row, and its empty state says "No saved shows / Open a show and tap the heart to save it here".

### Change list (priority order)

| # | What | Where | Figma | Current |
|---|------|-------|-------|---------|
| 1 | **Restructure the page** into sections: UPCOMING (hero = soonest, then compact rows for the rest), FIND MORE SHOWS, PAST SHOWS rail. Split the source list by `isPastEvent()` (`features/events/event-toggles.ts`). Sort upcoming soonest-first and past most-recent-first. | `saved-events-page.tsx` (rename to something like `profile-shows-page.tsx`) | sectioned | flat saved list |
| 2 | **New `EventHeroCard`**: flyer 361×370 r8 with an overlay tag, region eyebrow, Bold-19 title, bookmark toggle, ruled 3-column stat strip, full-width VIEW SHOW button. Use `EventFlyer` for the image, `eventRegion()` for "WASHINGTON", `formatEventDateRange` / `formatEventHours` for the values, and `tableCount` for "275+". | new `features/events/components/event-hero-card.tsx` | spec above | none |
| 3 | **New compact row variant**: 96×96 r6 thumb, region / title / timing, trailing chevron, no tags, no pin, no row padding (the page gutter provides it). Add it as `EventListCard variant="compact"` rather than a new component. | `event-list-card.tsx` | 96 square, Bold 15 title (`feedRowTitle`), Caption timing gray600, Regular 10 region | `list`: 117×123, Bold 14 (`titleXsmallBold`), Overline meta + pin + tags |
| 4 | **New past-show rail card**: 313 wide, aspect 361/370 flyer r8, region / title / timing under it, in a horizontal `ScrollView` with gap 8 and gutter insets. Wrap the rail in `PageSwipeGuard`, as the filter chips do, so the horizontal scroll doesn't page the profile tabs. Could be `EventListCard variant="poster"`. The existing `rail` variant (gray50, r12, p8, side-by-side) is a different design. | `event-list-card.tsx` + page | spec above | none |
| 5 | **Section header style.** No existing header matches. `SearchSectionHeader` `rail` = Label 14 gray900 + Overline gray900; `section` = SemiBold 15 + Caption-medium gray500; `SectionHeader` = Title sizes. Add a variant (e.g. `SearchSectionHeader variant="eyebrow"`, or promote it to the design system) with title `captionMedium` gray600 + 0.39 tracking and VIEW ALL `overlineMedium` gray600. | `features/catalog/components/search-section-header.tsx` (or `packages/design-system/src/components/section-header.tsx`) | Medium 13 / ls 0.39 gray600; Medium 12 gray600 | n/a |
| 6 | **"TIX ON SALE" overlay tag.** The new tone is inverse: gray900 bg, white Medium 11, px8/py4. `EventTag` today: `positive` = green100 + gray900 text, px6/py2. Add `tone="inverse"` with its own padding. | `event-list-card.tsx` `EventTag` | gray900 / white / 8×4 | green100 / gray900 / 6×2 |
| 7 | **VIEW SHOW button**: `Button size="xs"` (32h, px12) primary + `shape="rounded"` (r8). The label needs Medium 12, and `Button` has no such role (`caption` / `body` / `label` / `bodyMedium`). Add `labelStyleVariant="overline"` → `textStyles.overlineMedium`. | `packages/design-system/src/components/button.tsx` | Medium 12 | n/a |
| 8 | **Save glyph.** Figma uses `bookmark` (20) on the hero. The app saves shows with `Heart` / `HeartSolid` on the event detail page, and the empty-state copy says "tap the heart". Pick one icon app-wide (owner decision), then wire the hero toggle to `useSavedEvents().toggle`. | hero card + `event-detail-screen.tsx` + empty-state copy | bookmark | heart |
| 9 | **FIND MORE SHOWS row** → `router.push('/events')`: rule, outlined 42pt plus tile (`IconButton` rounded outlined, or a plain bordered View), Bold-15 title, Overline subtitle, chevron. Small local component, or reuse `ListRow` if its slots fit. | page | spec above | none |
| 10 | **Section separators**: 4pt `gray50` full-bleed bands between the hero block, the find-more block, and PAST SHOWS. `cardGrid.gap` (4) / `colors.gray50` already exist, so use those tokens, not literals. | page | 4pt gray50 | none |
| 11 | **VIEW ALL targets**: UPCOMING → `/events`; PAST SHOWS → `/events` with the PAST EVENTS toggle on (`event-toggles.ts`). That may need a route param to preselect the toggle. | page + events screen param | n/a | n/a |
| 12 | **Copy:** "VENDORS 275+". The model has `tableCount` (the detail page renders "275+ TABLES") and no vendor count. Decide whether VENDORS = `tableCount`+ or relabel to TABLES. | hero card | VENDORS | n/a |
| 13 | **Empty / partial states** (not drawn): no upcoming → skip the hero and show FIND MORE first; no past → hide that section; nothing at all → keep a `StateCard`, reworded to the chosen save icon. Loading/error: keep the current `InlineLoader` / `StateCard` pattern. | page | not drawn | exists for the flat list |

**Effort: L** (a new page structure, three new card treatments, a header variant, a tag tone, a Button label role, plus a product decision on the data source).

---

## Summary

| Frame | Screen | Effort |
|-------|--------|--------|
| 7104:36196 | PROFILE → COLLECTION (`portfolio-screen.tsx` + header/balance/search components) | **S** |
| 7085:28416 | PROFILE → SHOW (`saved-events-page.tsx`) | **L** |

### New components / variants needed
- `EventHeroCard` (featured show: flyer + overlay tag + bookmark + stat strip + VIEW SHOW).
- `EventListCard` variants `compact` (96 square row with chevron) and `poster` (313-wide rail card).
- `EventTag` tone `inverse`.
- Section header "eyebrow" variant (Caption-medium 13 + 0.39 tracking, gray600, with Medium 12 VIEW ALL). This probably belongs in `packages/design-system` so Search/Overview can share it.
- `Button` `labelStyleVariant="overline"` (Medium 12) for the 32pt compact primary button.
- `PortfolioBalanceHeader` `onPressLabel` (eyebrow picker) and a `CollectionSearchRow` switch to hide its summary row.

### Token changes / flags (per CLAUDE.md: fix tokens, not call sites)
- **`textStyles.body` = Regular 14, but the Figma library "Body" in both frames is Regular 15.** The token comment says "Figma 'Body' — 14/400 (was 15/20)". `get_design_context` reports the library style as 15 on 7104:36196 and on 7085:28497 / 28553 / 28529. Either the library moved back to 15 or these frames use a stale copy. Check the library before touching the token, because it is used app-wide. The Bold-15 titles in these frames map to `feedRowTitle` (Bold 15) either way.
- **Letter-spacing 0.39 (3%) on section titles** has no token (every library role is 0 tracking). Add one tracking value, or a dedicated text role, rather than a literal.
- Regular 10 (`captionTiny`), Medium 11 (`stepperLabel`), Medium 12 (`overlineMedium`), Medium 13 (`captionMedium`), and Bold 19 (`detailTitleBold`) all already exist. No new type roles are needed beyond the tracking.
- Colors used: gray0/50/100/200/300/500/600/700/900, blue100, green400. All exist. Radii 4/6/8/20: `radii.xs` / `sm` / `sheet`, and 6 is already a local constant (`FLYER_RADIUS`). Consider `radii` gaining a 6 if the compact thumb and other places keep using it.
- `CONTENT_BOTTOM_GAP` 24 → 16 (shared profile header constant; check the public profile).

### Open questions for the owner/designer
1. **SHOW tab data source:** your *saved* shows only (what the tab shows today), or *all* upcoming shows with saved ones first? The bookmark on the hero and "FIND MORE SHOWS" suggest saved/attending, but PAST SHOWS of a user who saved nothing would be empty.
2. **Tab copy:** "MASTERSET" (one word) intended, or a typo for "MASTER SET"? And "SHOW" (singular) vs "SHOWS"?
3. **Save icon:** switch the whole app from heart to bookmark, or keep the heart and treat the frame as drawn loosely?
4. **VENDORS vs TABLES** for `tableCount`.
5. **Avatar edit badge:** keep it (it is in code, not in the frame)?
6. **Search placeholder:** "SEARCH" per Figma, or keep the descriptive copy?
7. **Grading actions** row on the Collection tab: keep it where it is (not in the frame)?
8. **Library "Body" style:** 14 or 15? (see the token flags above)
9. Update `design-map.json`: add a PROFILE screen entry with these two node ids as the collection/show states, and mark 6642:5964 superseded (it no longer renders the profile).
