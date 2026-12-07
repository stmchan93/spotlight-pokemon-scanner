# Figma re-audit v2: Home tabs and their VIEW ALL pages (2026-12-06)

Second pass over the shipped redesign (main HEAD = staging) against Figma file `XRUD89H31ESUrvf9fGMtjW`. Read-only: no code changed. First pass: [home-tabs.md](home-tabs.md).

Frames:

| Frame | Screen | Status |
|---|---|---|
| `7104:36581` | Home → OVERVIEW | Close. Sealed tile type and the show rail card are still off. |
| `7037:20029` | TRENDING CARDS (VIEW ALL) | Matches, apart from recorded deviations and one nit. |
| `7127:4906` | **Home → SOCIAL, new frame** (replaces `6977:9085`) | New design changes: an inline composer, full-bleed post photos, tighter padding. |
| `7073:24819` | Home → CARD SHOWS | Matches, apart from divider/chevron colours and line weights. |
| `7073:25635` | ALL SHOWS | Matches. It shares the CARD SHOWS findings. |

**Not flagged (owner decisions):** body 14pt; overline Regular 12; card-tile type scale; no trend % on trending tiles; gray-200/gray-500 disabled buttons; "Search or ask anything…" pill copy with rotating hints; "CARD SHOWS" tab label; bookmark-from-anywhere; chart height 200; compose FAB (see S1, which is new information); Watchlist naming; USD only. The FOR YOU section is an intentional addition. Only its styling consistency is reviewed.

**Severity:** *visible* = a user would notice; *minor* = a few points or a colour step; *nit* = sub-point, stroke width, comments, or loading states.

**Summary: 4 visible, 11 minor, 10 nit.**

---

## Frame `7104:36581`: Home → OVERVIEW

Code: `features/home/screens/home-screen.tsx`, `features/home/pages/overview-page.tsx`, `features/home/components/overview-collection-card.tsx`, `features/portfolio/components/portfolio-balance-header.tsx`, `features/catalog/components/search-section-header.tsx` (`variant="home"`), `components/card-tile-grid.tsx`, `features/catalog/components/search-rail-tile.tsx`, `features/events/components/event-list-card.tsx` (`rail`), `features/for-you/components/*`.

### Differences

| # | Element | Figma | Current (file:line) | Severity | Fix |
|---|---|---|---|---|---|
| O1 | SEALED tile name / price | Name **Bold 15** gray-900 (`feedRowTitle`); price **Medium 14** gray-900 (`bodyMedium`) (7104:36652/53) | Name `captionMedium` (Medium 13), `search-rail-tile.tsx:82`; price `captionStrong` (SemiBold 12), `:97` | **visible** | Primitive. Change it for `placement="grid"` only; Search's SEALED rail keeps its own spec. The tile type-scale decision covered card tiles, not sealed. |
| O2 | Balance block vertical gaps | `gap-2` between "MAIN COLLECTION ⌄", the value row and the change row (7104:36883) | `topGroup.gap: 4` and `block.gap: 4`, `portfolio-balance-header.tsx:235,239` | minor | Shared with Profile → Collection (its comment cites 7104:36196 at 4). Check that frame. If it draws 2, use `spacing`-less literal 2 in both places. If not, add a prop. |
| O3 | UPCOMING SHOWS rail card radius | 8 (`radius-8`; the third card's 12 is a designer slip) | `radii.md` (12), `event-list-card.tsx:274` | minor | Call site: `radii.sm`. This was flagged in v1 and is still open. |
| O4 | Rail card summary gap | 6 (7104:36677) | `summaryRail.gap: spacing.xxxs` (4), `event-list-card.tsx:280` | minor | Use the existing `SUMMARY_GAP` (6). Flagged in v1, still open. |
| O5 | Rail card timing divider colour | `#717171` (gray-600), 1pt × 16 | `gray300`, `event-list-card.tsx:142` | minor | Call site: `gray600` for the rail variant. The `list` variant has its own frame. |
| O6 | FOR YOU chips vs the page's other selector (consistency) | No Figma. The only selector on this page is the chart range row: Medium 14, gray-100 fill on the selected pill (radius 8), transparent otherwise, gray-700/900 labels. | `PillButton tone="filled"` with a caption label: solid **black** selected chip, gray-100 unselected, 32 tall. `for-you-mode-chips.tsx:26-34` | minor | Consider the range-pill treatment (gray-100 selected / gray-900 label) so the page has one selector style. Also, the chip `ScrollView` sits inside the 16 gutter (`overview-page.tsx:387`), so chips clip at the gutter instead of the screen edge. |
| O7 | Show rail card save | Owner decision: bookmark on shows from anywhere. CARD SHOWS / All Shows rows have it. | The Overview rail card (`EventListCard variant="rail"`) has no bookmark, `overview-page.tsx:465`, `event-list-card.tsx:107-169` | minor | Add `onToggleSave` / `saved` to the rail variant via `useEventSave`. |
| O8 | UPCOMING SHOWS → VIEW ALL target | No frame. CARD SHOWS' VIEW ALL opens ALL SHOWS. | Selects the CARD SHOWS tab, `home-screen.tsx:113`, `:123` | minor (behaviour) | Decide: `/shows` (consistent with the CARD SHOWS tab) or the tab. |
| O9 | SEALED tile side padding | px 24 (7104:36649) | `gridTile.paddingHorizontal: spacing.xs` (12) overrides `sealedTile`'s 24, `search-rail-tile.tsx:129-132` | nit | Looks deliberate: Figma's 150-wide name overflows a 24-padded tile. Leave it, or move it to 24 with O1. |
| O10 | ↗ stroke | 1.35 | 1.5, `overview-collection-card.tsx:174` | nit | Call site. |
| O11 | Loading states | Grid is full-bleed | Skeleton grids are inset by the gutter (`overview-page.tsx:323`). The FOR YOU/TRENDING pending skeleton has no header, so a title pops in on resolve (`:384`). | nit | Use the `cardGrid` layout for skeletons. Optionally reserve the header row. |
| O12 | Stale comments | | `home-screen.tsx:35` ("labels it SHOW"), `:51-53` ("OVERVIEW · SOCIAL · SHOW"); `overview-page.tsx:78` (`/events` default) | nit | Comment-only. |

**Recorded deviation (not counted):** trending tiles draw no condition line ("NEAR MINT" / "PSA 10") and no "N ▢" quantity (`overview-page.tsx:258-260`). `design-map.json` records the quantity as mock data. Trending prices are raw NM, so a "NEAR MINT" line would be truthful if wanted.

### Confirmed matching

- **Header.** 44pt pill + 16 + 44pt bell. AI gradient ring, 10 insets, 8 gap, 20pt search glyph `#A0A0A0`, Light 13 gray-500, 20pt flare trailing.
- **Tabs sheet.** White, 20 top radius, 16 top padding, Caption 13 labels (Medium gray-900 active / Regular gray-600), 2pt underline, 0.5 gray-300 rail.
- **Collection band.** Gray-50, 8 padding. White card, 1pt gray-100 stroke, radius 8. 16 content inset.
- **Balance and range row.** "MAIN COLLECTION" Medium 12 gray-600 + 16pt `#717171` chevron, tappable. Display 29 value. 32pt gray-100 eye button with an 18pt eye. ▲ SemiBold 14 green-400 with the 7pt triangle. Range pills: Medium 14, gray-700 / gray-900 selected, gray-100 selected at radius 8, unselected radius 4, 12/4 padding, 8 gap. ↗ 18pt at 16/16.
- **Section rhythm.** 16 under the band, 24 between sections, 8 from header to content.
- **`SearchSectionHeader variant="home"`.** Bold 14 gray-900 title, Regular 13 gray-600 count with a 4 gap, Medium 12 gray-500 VIEW ALL, bottom-aligned.
- **Card grid.** Gray-50 band, 4 gap/py, white tiles, inner corners at radius 4, 16 padding, 136 art, 12 art→copy, 4 between lines, 12 to the price. Copy: "TRENDING CARDS".
- **Sealed grid.** 2×2, 8 gaps, gray-50 radius 8, 16 vertical padding, 140 art, 16 art→copy, 8 copy gap. Title "SEALED" + "1.2K".
- **Show rail card.** 316 wide, gray-50, 8 padding, 8 gap, 117×123 flyer at radius 6, Bold 14 title, Regular 12 gray-700 meta, 16pt pin `#4A4A4A`, 2 pin gap, 12 between cards, gutter padding.
- **FOR YOU (consistency).** The header uses the same `home` variant as TRENDING CARDS; tiles are the same `InventoryCardTile` grid; 8 header→chips→grid. The price-move line is SemiBold 14 green/red with the same triangle language as the balance change, so it reads consistently. Only the chips differ (O6).

---

## Frame `7037:20029`: TRENDING CARDS (VIEW ALL)

Code: `features/market/screens/trending-screen.tsx`, `packages/design-system/src/components/centered-toolbar.tsx`, `components/card-tile-grid.tsx`.

| # | Element | Figma | Current | Severity | Fix |
|---|---|---|---|---|---|
| T1 | Title → subtitle gap | 4 (7037:20851) | `TITLE_SUBTITLE_GAP = 2`, `centered-toolbar.tsx:9` | nit | ALL SHOWS draws 2 (7073:25638), so Figma disagrees with itself. Keep the token at 2 and ask the designer to align. |
| T2 | Loading skeleton | Full-bleed grid | Skeleton inset by the gutter, `trending-screen.tsx:280` | nit | Same as O11. |

**Recorded deviations (not counted):** no condition/quantity line; "N RESULTS" = cards returned (no API total); the filter sheet isn't drawn.

**Confirmed matching:**
- Toolbar: 44pt glass back (24pt `nav-arrow-left`) and filter bubble (24pt `filter-list`), centred SemiBold 15 gray-900 "TRENDING CARDS", Regular 12 gray-500 "N RESULTS", toolbar at the safe-area top.
- 16 from toolbar to grid.
- Grid: gray-50, 4 gap and padding, white tiles with inner-corner radius 4, 16 padding, 136 art, copy rhythm as on Overview.
- No tabs, chips or ranks on the page.
- The filter badge sits on the bubble.

---

## Frame `7127:4906`: Home → SOCIAL (new frame)

**Identification:** this is Home → SOCIAL. Its tab rail reads OVERVIEW · SOCIAL · SHOW with SOCIAL selected, and it holds the AI pill + bell and a feed of news and posts. It is newer than `6977:9085` and changes that design. `design-map.json` doesn't list it yet: point the Home `social` state at `7127:4906`.

Code: `features/home/pages/social-page.tsx`, `features/social/components/feed-row-view.tsx`, `post-card.tsx`, `news-article-row.tsx`, `compose-post-fab.tsx`.

| # | Element | Figma | Current | Severity | Fix |
|---|---|---|---|---|---|
| S1 | **Inline composer row** (new) | Top of the feed (7172:10061): gray-50 band, 4 padding. Inside it a white row, radius 4, 8 padding, space-between: 24pt `plus` (gray-700, 1.5 stroke) + 4 gap + "WHATS ON YOUR MIND?" Regular 12 gray-600 (`overline`), with a 20pt `media-image` (gray-700, 1.25 stroke) at the right. 48 tall in total. | Not built. Posting is the floating `ComposePostFab`, `social-page.tsx:417`. | **visible** | The FAB was recorded as a known deviation *because nothing was drawn*. The design now has a compose entry. Owner to decide: build this row as the `FlatList` header (signed-in only) and drop the FAB, or keep the FAB. The image icon would open the composer with the photo picker. Copy is "WHATS" (no apostrophe) in Figma. |
| S2 | **Post photo frame** | Full-bleed: 393 wide, 3:4 (393×491), **no radius, no side inset** (7127:4946) | 16 side inset (`mediaColumn.marginHorizontal: 16`, `post-card.tsx:1163`) and `radii.md` (12) corners (`:1063`) | **visible** | `PostCard` is shared (feed, post detail, profile Activity). Add a `mediaBleed`/`homeFeed` prop passed from `feed-row-view.tsx`, or apply it app-wide if the owner wants one post look. |
| S3 | **Post card vertical padding** | py **8**. Header→body 8, body→photo 8, photo→reactions 8 (7172:10062). | `cardContent` paddingTop/Bottom `spacing.sm` (16), `post-card.tsx:1131-1132`. Reactions get an extra `marginTop: 2` (`:1181`, so 10). | **visible** | Same prop as S2 (8 / 8, no +2) or app-wide. The 8 stack gap already matches. |
| S4 | News lead vertical padding | py 8, gap 8 (7127:4908) | `card.paddingVertical: spacing.xs` (12), `news-article-row.tsx:344`. The gap already uses `homeLeadGap` (8). | minor | Add a home-feed padding override (8). 6977:9346 drew 12, so this changed in the new frame. |
| S5 | Text-only news row | Source + 2-line title only, **no reactions**, py 8 (7127:4964, 7174:11479; both drawn the same) | Always draws `PostMetricsRow` (`news-article-row.tsx:287`). py 12 (`:344`). | minor | When `homeFeed && !lead`, hide the metrics row and use py 8. v1 noted the old frame drew both; the new frame drops reactions on both rows. |
| S6 | Lead title lines | 2 lines (36pt box) | `TITLE_MAX_LINES = 5`, `news-article-row.tsx:24`, `:219` | nit | `HOME_TITLE_MAX_LINES` (2) when `homeFeed`. |

**Confirmed matching:**
- **Rows and bands.** 4pt gray-50 bands between rows. News source Medium 13 gray-400. News title Medium 14 gray-900. Lead image 361:191 at radius 8, 16 inset.
- **Post header.** 40 avatar, 8 gap, SemiBold 16 name, Regular 12 gray-600 date, 4 gap. FOLLOWING chip: gray-50, 10/6 padding, radius 6, Regular 13 gray-900. 16 gap to a 24pt ⋯.
- **Post body.** Medium 14 gray-800. Photo aspect 3:4.
- **Reactions.** 20pt icons, SemiBold 13 counts, 4 within a group, 20 between groups, share 16×18 at the right, bottom-aligned.

---

## Frame `7073:24819`: Home → CARD SHOWS

Code: `features/home/pages/events-page.tsx`, `features/events/components/show-sections.tsx`, `event-feature-card.tsx`, `event-list-card.tsx` (`compact`, `poster`, `EventTag`, `EventTimingLine`), `event-bookmark-button.tsx`, design-system `SectionEyebrowHeader` and `SectionBand`.

| # | Element | Figma | Current | Severity | Fix |
|---|---|---|---|---|---|
| C1 | Compact-row chevron | 20pt `nav-arrow-right`, **`#717171` (gray-600)**, ~1.25 stroke (filled-outline export) | `gray900`, strokeWidth 1.5, `event-list-card.tsx:198` | minor | Call site: `gray600`, stroke 1.25. |
| C2 | Timing divider (compact rows + past posters) | 1pt × 16, **`#4A4A4A` (gray-700)** (7073:25104) | `gray300`, `event-list-card.tsx:67` (`EventTimingLine`) | minor | Call site: `gray700` (matches the text beside it). v1 wrongly said gray-300. |
| C3 | Hero stats rules | **1pt** `#E8E8E8` (gray-200) (7073:25067, 25078) | `borderWidths.rule` (0.5) gray-200, `event-feature-card.tsx:145` | nit | `borderWidths.containerRule`. |
| C4 | Bookmark stroke | 1.25 (outline state, 7073:25650) | 1.5, `event-bookmark-button.tsx:7` | nit | `STROKE_WIDTH = 1.25`. |

**Confirmed matching:**
- **Spacing.** 24 from the tab rule to UPCOMING (`events-page.tsx:130`). Header→hero 8.
- **Section headers.** UPCOMING / PAST SHOWS: Medium 13, +0.39 tracking, gray-600. VIEW ALL: Medium 12 gray-600 (`sectionEyebrow` / `overlineMedium`).
- **Hero flyer and tag.** 361×370 at radius 8. TIX ON SALE tag: gray-900, white Medium 11, radius 4, 8/4 padding, 8/8 offset.
- **Hero layout.** 12 flyer→summary→button. Summary gap 8. Eyebrow: Regular 10 gray-700, region. Title Bold 19. 6 title gap. 20pt bookmark top-right (solid when saved).
- **Hero stats.** 6 rule→stats→rule. 88-wide columns 40 apart. Labels Regular 10 gray-600, values Medium 14 gray-900, 4 label gap. HOURS "10AM-5PM" with no spaces. VENDORS "275+".
- **VIEW SHOW.** Gray-900, 32 tall, radius 8, Medium 12 white, full width.
- **Bands.** 16 / 4pt gray-50 band / 16 around the compact list and before PAST SHOWS.
- **Compact rows.** 96×96 at radius 6, 12 gap, 6 line gap, Regular 10 gray-700 state eyebrow, Bold 15 title, Regular 13 gray-700 timing, 8 gaps, 16 between rows, 3 rows.
- **Past rail.** 8 header→rail. 313-wide posters, flyer 361:370 at radius 8, 8 gap, city eyebrow, Bold 15 title, timing line, 8 between cards, gutter padding.
- **Bookmarks.** The bookmark on compact rows and posters is the owner decision, so it isn't flagged.

---

## Frame `7073:25635`: ALL SHOWS

Code: `features/events/screens/all-shows-screen.tsx`, `show-sections.tsx`, design-system `CenteredToolbar`.

C1–C4 apply unchanged (same components). Nothing else differs.

**Confirmed matching:**
- **Toolbar.** Centred SemiBold 15 "ALL SHOWS" over Regular 12 gray-500 "N RESULTS" with a 2 gap. 44pt glass back and filter bubble with the count badge.
- **Upcoming section.** 24 to UPCOMING. UPCOMING has no action. Hero as on CARD SHOWS (tag only when on sale).
- **List.** 16 / band / 16. Compact rows 8 apart, 5 per page.
- **SHOW MORE.** 16 above. White, 1pt gray-200, radius 8, 32 tall, Medium 12 gray-900, full width.
- **Past section.** 16 / band / 16, then PAST SHOWS with no VIEW ALL, 8 to the rail.

**Recorded deviation:** the filter sheet isn't drawn.

---

## Registry (`design-map.json`) follow-ups (nit)

- Home `social` state: `6977:9085` → **`7127:4906`**.
- Home notes still say "trending tiles keep the trend badge" and "SHOW is the label only". Both are stale: there is no trend badge (owner 12/06) and the label is CARD SHOWS. TrendingCards notes also say "tiles keep the trend badge".
- If S1 is not adopted, record "compose FAB instead of the inline composer row (7172:10061)" as the deviation.

## Fix list by type

- **Token / primitive:** O1 (`SearchRailTile` grid typography). T1 is a designer question only.
- **Shared component, needs a prop or app-wide decision:** S2, S3 (`PostCard`); S4–S6 (`NewsArticleRow` home-feed branch); O2 (`PortfolioBalanceHeader`, shared with Profile).
- **Call-site constants:** O3, O4, O5, O7, C1, C2, C3, C4, O10.
- **Product decisions:** S1 (composer vs FAB), O6 (FOR YOU chip style), O8 (Overview UPCOMING SHOWS → VIEW ALL target).
