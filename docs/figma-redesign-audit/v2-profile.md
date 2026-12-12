# Figma redesign re-audit v2: PROFILE tab (7104:36196, 7085:28416)

Re-audited 2026-12-06 against `main` HEAD (redesign implemented and on staging). Read-only: no code changed.
Figma file `XRUD89H31ESUrvf9fGMtjW`. Method: `get_design_context` on both frames, plus the exported SVG assets for exact icon and rule colors and strokes. Then a line-by-line comparison with the RN code.

Owner decisions not flagged (README "Owner decisions" + task brief): body 14pt; Overline Regular 12; card-tile type scale; tab labels "MASTER SET" / "CARD SHOWS"; bio gap 16 + header min height 253; shows saved with a bookmark (including the bookmark on compact rows and poster cards, which the frame doesn't draw); disabled buttons gray200/gray500; Watchlist naming; USD only; chart height 200.
Deviations already recorded in `design-map.json` are listed separately, not counted as findings: search placeholder copy, avatar edit badge, sort-arrow direction.

## Plain-English summary

- **Both tabs are now close to Figma.** All the big v1 items are built: the picker in the balance eyebrow, the summary row removed, the tab labels, the SHOW-tab hero, compact rows, FIND MORE SHOWS, and the PAST SHOWS rail. Every vertical gap on the SHOW tab matches Figma to the point.
- **One visible change is new in Figma:** the COLLECTION frame now draws the grading entry as a plain **"✦ GRADE COLLECTION"** text link (20pt flare, Regular 12, gray900), 16 under the chart and 8 above the search. The app shows a white outlined pill, "Grade my collection" (Label 14, mixed case), 32 under the chart and 16 above the search. The design-map still calls this row "an app addition", but it is drawn now.
- **The rest are color and weight details on the SHOW tab:** the chevrons should be gray600 (code: gray900), the compact row's date/hours line should be gray600 (code: gray700), the "|" dividers should be gray600/gray700 (code: gray300), and the FIND MORE SHOWS rule should be a 1pt gray200 line (code: 0.5pt gray300).
- `design-map.json` is out of date for this screen. It still says "SHOW tab redesign NOT built" and "MASTERSET · SHOW".

## Code map

| Figma | Code |
|---|---|
| Route | `apps/spotlight-rn/src/app/(tabs)/profile.tsx` → `features/home/screens/own-profile-screen.tsx` → `PortfolioScreen` |
| Cover / identity / stats / bio | `features/profile/components/profile-header.tsx` |
| Tabs | `packages/design-system/src/components/page-tabs.tsx` (`underline`, `gutter-flush`), labels at `portfolio-screen.tsx:182-189` |
| Balance | `features/portfolio/components/portfolio-balance-header.tsx` |
| Range pills + chart | `features/portfolio/components/portfolio-chart-card.tsx` |
| GRADE COLLECTION | `features/grading/components/grading-collection-actions.tsx`, mounted at `portfolio-screen.tsx:1808-1815` |
| Search + view toggle | `features/portfolio/components/collection-search-row.tsx` → DS `SearchField size="collection"` |
| Chips | `features/portfolio/components/collection-filter-chip-row.tsx` → `PillButton` |
| SHOW tab page | `features/portfolio/components/saved-events-page.tsx` → `features/events/components/show-sections.tsx` |
| Hero | `features/events/components/event-feature-card.tsx` |
| Compact row / poster / tag / timing line | `features/events/components/event-list-card.tsx` |
| FIND MORE SHOWS | `features/events/components/find-more-shows-row.tsx` |
| Section header / band | DS `section-eyebrow-header.tsx`, `section-band.tsx` |

(Paths are relative to `apps/spotlight-rn/src/` unless they start with `packages/`.)

---

## Frame 7104:36196: PROFILE → COLLECTION

### Differences

| # | Element | Figma | Current (file:line) | Severity | Fix at |
|---|---|---|---|---|---|
| C1 | **Grading entry: style** | Plain row, no container: 20pt flare (gradient-stroked star) + 4 gap + "GRADE COLLECTION", Regular 12 (Overline) gray900 (7174:12024) | `PillButton tone="filter" size="sm"`: white, 1pt gray200 stroke, r8, h32, px12, Label 14, 16pt `EkalightAiSparkle` (`grading-collection-actions.tsx:26-33`) | **visible** | Call site: drop the pill and render a pressable row with `EkalightAiSparkle size={20}` + `typography.overline` gray900, gap `spacing.xxxs`. A small "text link with leading glyph" might already belong in the DS. |
| C2 | **Grading entry: copy** | `GRADE COLLECTION` (uppercase) | `Grade my collection`, mixed case, not uppercased (`grading-collection-actions.tsx:27`; owner renamed it 2026-11-29) | **visible** | Call site (copy). **Owner check:** Figma now drops "my". |
| C3 | **Chart → grading gap** | 16 (plot ends y345, Search Container starts y361) | 32 = chrome `gap` 16 + `gradingActionsWrap.marginTop: spacing.sm` (`portfolio-screen.tsx:2513-2515`) | **visible** | Call site: remove the `marginTop`. |
| C4 | **Grading → search gap** | 8 (Search Container is a column, gap 8: grade row / search / chips) | 16 (chrome `gap: 16`, `portfolio-screen.tsx:2433`) | minor | Call site: give the grading wrap `marginBottom: spacing.xxs - 16`, the same trick `searchRowWrap` uses (`:2427`). Or group grade/search/chips in one `gap: spacing.xxs` column, which is the cleaner fix. |
| C5 | Delta line height | `leading-[1.5]` on SemiBold 14 → 21pt row (7104:36246) | `textStyles.titleXsmall` lineHeight 18 (`portfolio-balance-header.tsx:280-282`) | nit | Hidden: Figma's 3pt is absorbed, and the time filter still lands at y169 (24 below the 18pt row = 21 below the 21pt row). Leave it. |
| C6 | Eyebrow chevron stroke | 1.2 on a 16 grid | iconoir default 1.5/24 → 1.0 effective at 16 (`portfolio-balance-header.tsx:147`) | nit | Call site: `strokeWidth={1.8}` (1.2 × 24/16). |
| C7 | Eye glyph stroke | 1.35 on an 18 grid | default → 1.125 effective (`portfolio-balance-header.tsx:169,171`) | nit | Call site: `strokeWidth={1.8}`. |
| C8 | Token hygiene | n/a | Literal gaps `4` / `8` / `2` in `portfolio-balance-header.tsx:235,239,255,265,270`, `16` in `collection-search-row.tsx:151`, `8` / `12` / `4` in `portfolio-chart-card.tsx:1159,1192-1201` | nit | Swap in `spacing.xxxs` / `xxs` / `sm` / `xs`. No visual change. |

### Recorded deviations (already in design-map, left alone)
- Search placeholder: Figma `SEARCH`; code `Search by card, set or grade` uppercased (`collection-search-row.tsx:109`).
- Avatar edit badge: absent in Figma; code shows it in the new layout (`portfolio-screen.tsx:1682`).
- Sort arrows: code points down for highest/newest first; Figma draws PRICE ↑ / DATE ↓.

### Confirmed matching
- **Toolbar:** menu bubble left and bell right, 44pt glass bubbles on the 16 gutter.
- **Identity:** avatar 82 slot at y128 (`HOME_AVATAR_TOP` 69 under the 59pt status bar), gap 12 to the identity column. Handle `titleMedium` (SemiBold 19) white + `VerifiedSeal` 20, gap 4. Link row `Link` 20 + `label` blue100, gap 4. Column gap 4.
- **Stats + bio:** stats `label` white, gap 16, 12 below the identity row. Bio placeholder `labelLight` (Light 13) white, uppercase, 8 below. Sheet 16 below the bio (owner) and radius 20.
- **Tabs:** COLLECTION · POST · MASTER SET · CARD SHOWS, 16 sheet-top → label, px12 boxes flush. Selected Caption-medium gray900 + 2pt gray900 underline; inactive Caption gray600; 8 word → underline; 0.5 gray300 rail.
- **Balance:** 24 from the tab rule to the eyebrow. Eyebrow `overlineMedium` (Medium 12) gray600 + 16pt `NavArrowDown` gray600, gap 0, tappable, opens the picker. Column gap 4. Value `display` (Bold 29) gray900. Eye `IconButton` 32 circle filled gray100 with an 18 glyph, gap 8. Delta 7pt triangle (Figma path verbatim) + SemiBold 14 green400, gaps 2 / 4.
- **Range pills:** left on the gutter, gap 8, px12 / py4, `label` (Medium 14) gray700. Selected gray100 + r8 + gray900; unselected r4.
- **Search row:** no name/TOTAL row (`showSummary={!newTabLayout}`). `SearchField` muted gray100, h40, r8, 16pt gray500 search glyph, Light 13 gray500 placeholder. 40pt rounded filled view toggle with a 16 glyph, gap 8.
- **Chips:** 8 below the search. ALL · WATCHLIST · A-Z · PRICE · DATE · UNGRADED · GRADED in that order. `PillButton` h32, px16, r8. Active gray900/white; inactive white + gray200 stroke, Caption 13. Sort arrows 12pt at 0.75 effective stroke, which matches Figma.
- **Grid:** 16 from the chips to the grid. gray50 ground, 4 gap / 4 vertical padding, white tiles with 4pt inner-edge radii, p16, gap 12, art 136. Tile type follows the owner decision.

---

## Frame 7085:28416: PROFILE → CARD SHOWS

Vertical rhythm in sheet coordinates. Figma vs code, all equal:

| Gap | Figma | Code |
|---|---|---|
| tab rule → UPCOMING | 24 (y66) | `saved-events-page.tsx:134` `spacing.lg` ✓ |
| header → hero | 8 (y84 → 92) | `show-sections.tsx:143` `spacing.xxs` ✓ |
| hero internals | flyer 361×370 r8, gap 12, title column gap 6, summary gap 8, rules ±6, stat cols 88 / gap 40, label → value 4, button h32 | `event-feature-card.tsx:13-18,119-159` ✓ |
| hero → band → rows | 16 / 4 / 16 (y616 / 632 / 652) | `show-sections.tsx:145` band `marginVertical: spacing.sm` ✓ |
| row gap | 8, 3 rows | `saved-events-page.tsx:69-70` (`spacing.xxs`, `PROFILE_SHOW_ROW_LIMIT` 3) ✓ |
| rows → FIND MORE rule | 16 (y956 → 972) | `show-sections.tsx:152` ✓ |
| rule → row | 16 | `find-more-shows-row.tsx:44` ✓ |
| FIND MORE → band → PAST header | 16 / 4 / 16 (y1030 / 1046 / 1066) | ✓ |
| header → rail | 8 (y1084 → 1092) | ✓ |
| rail | cards 313, gap 8, 16 gutter inset | `show-sections.tsx:155-158`, `event-list-card.tsx:26` ✓ |

### Differences

| # | Element | Figma | Current (file:line) | Severity | Fix at |
|---|---|---|---|---|---|
| S1 | **Compact-row chevron color** | `nav-arrow-right` fill #717171 = **gray600** (7085:28507) | gray900 (`event-list-card.tsx:198`) | **visible** | Call site (one line in the shared variant). |
| S2 | **FIND MORE SHOWS chevron color** | gray600 (7085:28562) | gray900 (`find-more-shows-row.tsx:35`) | **visible** | Call site. |
| S3 | **Compact-row timing text color** | Caption 13 **gray600** (7085:28504/28506) | gray700, shared by compact and poster (`event-list-card.tsx:61`) | minor | `EventTimingLine` needs a `tone` (compact gray600, poster gray700, which Figma 7085:28541 draws), or pass the color per variant. Check Home → SHOW (7073:24819) before changing the shared default. |
| S4 | **Timing "\|" divider color** | Compact line #717171 (gray600); poster line #4A4A4A (gray700). 16 tall. | gray300 for both (`event-list-card.tsx:67`) | minor | Same fix as S3: the divider takes the text color. |
| S5 | **FIND MORE SHOWS top rule** | 1pt **gray200** (#E8E8E8; `Line 12`, stroke 1) | `borderWidths.rule` (0.5) gray300 (`find-more-shows-row.tsx:20,43`) | minor | Call site color → gray200. Thickness: see S6. |
| S6 | Hero stat rules thickness | 1pt (same `Line 12` asset, stroke 1) | `borderWidths.rule` 0.5, gray200 correct (`event-feature-card.tsx:49,145`) | nit | If the 1pt Figma line is intended, use `borderWidths.containerRule` (1) in both S5 and S6. Otherwise leave it; 0.5 is the app-wide hairline. **Designer check:** the tab rail in the same frame is drawn 0.5. |
| S7 | Date range dash | Hyphen: "DEC. 12-13", "JAN. 30-31" | En dash "12–13" (`features/events/event-format.ts:28,30`) | nit | Typographic choice. Leave it unless the owner wants a literal match. |
| S8 | Hero title wrap | `whitespace-nowrap`, one line | `numberOfLines={2}` (`event-feature-card.tsx:83`) | nit | Reasonable for long names. Leave it. |
| S9 | Partial states not drawn | n/a | Only past saves → no UPCOMING header, and FIND MORE sits directly 24+16 under the tab rule. No saves → `StateCard` "No saved shows" + FIND MORE (`saved-events-page.tsx:92-100`). | nit / owner | Behaves sensibly. No Figma to compare against. |

### Confirmed matching
- **Section headers** (`SectionEyebrowHeader`): title `sectionEyebrow` (Medium 13, ls 0.39) gray600; VIEW ALL `overlineMedium` gray600; bottom-aligned; copy UPCOMING / PAST SHOWS / VIEW ALL.
- **Hero:**
  - Flyer `width × 370/361` → 361×370 at 393 wide, `radii.sm` 8.
  - TIX ON SALE `EventTag tone="inverse"`: gray900, white `stepperLabel` (Medium 11), px8 / py4, r4, inset 8/8.
  - Region `captionTiny` (Regular 10) gray700 "WASHINGTON" via `eventRegion`. Title `detailTitleBold` (Bold 19).
  - Bookmark 20, solid gray900 when saved, at the top right of the summary.
  - Stats: labels `captionTiny` gray600, values `bodyMedium` (Medium 14). HOURS "10AM-5PM", no spaces. VENDORS = `tableCount+`.
  - VIEW SHOW: `Button xs dark rounded`, h32, r8, `labelStyleVariant="overline"` (Medium 12), uppercase.
- **Compact row:** 96×96 flyer r6, gap 12, column gap 6, region `captionTiny` gray700, title `feedRowTitle` (Bold 15), chevron 20 at an effective stroke of 1.25. The extra bookmark is the owner decision.
- **FIND MORE SHOWS:** 42 tile (white, 1pt gray200 stroke, r8, `Plus` 20 gray900), gap 12. Title `feedRowTitle` gray900, subtitle `overline` (Regular 12) gray600, line gap 6. Opens `/shows`.
- **Bands:** `SectionBand`, 4pt gray50, full bleed.
- **Poster:** 313 wide, flyer aspect 361/370 r8, gap 8. City eyebrow "SEATTLE" `captionTiny` gray700, title Bold 15, timing Caption gray700. The rail sits in a `PageSwipeGuard`.
- **Tabs:** CARD SHOWS selected (Caption-medium + underline), the others Caption gray600.

---

## Docs / registry

| # | What | Where | Severity |
|---|---|---|---|
| D1 | The Profile entry's `notes` are stale: "Tabs COLLECTION · POST · MASTERSET · SHOW" (now MASTER SET / CARD SHOWS), "SHOW tab redesign … NOT built" (it is built), and "grading actions row are app additions" (Figma now draws it, see C1-C4). | `design-map.json` (Profile entry, ~line 719) | nit |
| D2 | The Profile `componentPaths` leave out the SHOW-tab components it renders: `show-sections.tsx`, `event-feature-card.tsx`, `event-list-card.tsx`, `find-more-shows-row.tsx`, `grading-collection-actions.tsx`. `deepLink` is still `TODO(dev route)`. | `design-map.json` | nit |

## Fix list, in priority order

1. **C1-C4:** restyle the grading entry as the Figma "✦ GRADE COLLECTION" text row (20pt flare, Overline gray900) with 16 above and 8 below. The copy change ("my" dropped) needs an owner OK. All call-site changes; no token change.
2. **S1, S2:** chevrons gray900 → gray600 (two one-line call-site changes).
3. **S3, S4:** add a `tone` to `EventTimingLine` (compact gray600, poster gray700); the divider follows the text color. Verify against Home → SHOW first, because the component is shared.
4. **S5 (+S6):** FIND MORE rule color gray300 → gray200. Decide 1pt vs 0.5 once, for both rules.
5. **D1, D2:** refresh the design-map entry.
6. Nits C5-C8, S7-S8 are optional.

No token changes needed: every value above already exists as a token (`gray600`, `gray200`, `overline`, `spacing.xxs`/`xxxs`, `borderWidths.containerRule`).
