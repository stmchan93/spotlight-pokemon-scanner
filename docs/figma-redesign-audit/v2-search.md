# Figma redesign re-audit v2: Search + filters

Read-only re-audit, 2026-12-06, of `main` (what staging runs) against Figma file `XRUD89H31ESUrvf9fGMtjW`. No code was changed. The first pass is in [search.md](search.md).

**Owner decisions are not counted as differences:** body text 14; overline Regular 12 (including Figma's Medium 11 eyebrows); disabled buttons gray-200 with a gray-500 label; placeholder "Search or ask anything…" with rotating hints; the RESULTS rail keeps the underline; EVENTS removed; the filter button is always the light glass bubble with a badge; USD only.

Severity: **visible** = a user would notice; **minor** = noticeable side by side; **nit** = 1–3pt or a sub-pixel stroke.

## Summary

| Frame | State | Visible | Minor | Nit |
|---|---|---|---|---|
| 7021:18626 | FOCUSED (empty field, keyboard up) | 0 | 1 | 3 |
| 7021:19498 | Filter sheet over the focused field | 0 | 1 | 1 |
| 6986:16991 | TYPING "Gen" (suggestions) | 1 | 1 | 3 |
| 7127:4064 | NEW: a duplicate of Home → OVERVIEW 7104:36581 (not a Search state) | 0 | (shares the flare item) | 0 |
| 6808:13145 | Filter sheet: Default / Ungraded / Graded | 1 | 3 | 6 |
| 6797:11921 | Grading Filter (ALL / UNGRADED / GRADED) | 0 | 0 | 1 |
| **Total** | | **2** | **6** | **14** |

Almost everything in search.md has shipped: the AI field shell, the glass back and filter bubbles, the 16 header gap, the bare text rail 24 under the field, the empty FOCUSED body, the typed suggestion rows, the 13pt section titles, Regular 12 chips with 7pt padding, LANGUAGE as chips, Caption 13 check rows, and the muted disabled CONFIRM.

**Top items**
1. **MIN/MAX eyebrow colour (visible).** It renders `#4D4F57` (`textSecondary`, from the `overline` token), but Figma is gray-500 `#A0A0A0`. Fix it in `TextField`, not per screen.
2. **Clear ✕ while typing (visible; waiting on the owner).** Figma has only the flare in the trailing slot. Decide what the flare does and whether it replaces the ✕.
3. **Flare glyph (minor).** The search field and Home's pill draw `EkalightAiFlare`: a star plus a small spark (Social's 6597:3481). These frames draw `flare`: one outlined star with a 1pt gradient stroke. That is `EkalightAiSparkle`'s shape.
4. **Card suggestion title colour (minor).** Figma draws card rows gray-700 and collector rows gray-900. The code uses gray-900 for both.
5. **Grade chips are 33pt tall (minor).** Figma is 30. They use `size="sm"` (32 minimum height, 8 vertical padding) instead of the 7pt `xs` shell the other chips use.
6. **Sheet title copy (minor).** Figma says "SEARCH FILTER" in Default, Ungraded and 7021:19498, but "FILTER" in Graded. The code says "FILTER".

---

## Frame 7021:18626: SEARCH, FOCUSED

**Maps to:** `search-screen.tsx` `renderHeader` (phase `focused`) and `renderFieldActive`.

**Matches ✓**
- Header row: back, field and filter are 16 apart (`styles.searchRow.gap = spacing.sm`, :1306). The row sits on the 16 gutter, directly under the safe-area top (Figma y=59).
- Back: 44pt glass bubble with a 24pt `nav-arrow-left` (`ChromeBackButton iosGlyphs="iconoir"`, :482), on both platforms.
- Field (`SearchField variant="ai"`): 44 tall (`searchFieldAiHeight`), pill radius, 10 side padding, 8 gaps, glass fill (`GlassSurface` or `glassFallback`), 1pt `gradients.ekalightAi` ring (`GradientRing`).
- Search glyph: 20pt, gray-500, stroke 1.875 on Figma's 20 grid (= 2.25 on iconoir's 24; search-field.tsx:38-40).
- Placeholder type: Light 13 gray-500 (`typography.placeholder` via `usePlaceholderTypography`). The copy follows the owner decision.
- Typed text: Medium 14 (`typography.label`) in `textPrimary`.
- Trailing flare: 20pt (`FLARE_GLYPH`, :125) at the field's trailing edge. See the glyph-shape difference below.
- Filter: 44pt `GlassNavBubble` medium with a 24pt `FilterList` in gray-900. It stays visible while the field is focused or typing (:527-544).
- Rail: `PageTabs align="text" indicator="none" labelSize="label"`. It sits 24 under the field (`textRail.marginTop = spacing.lg`, :1332) with 16 between words, starting on the 16 gutter. Active is SemiBold 14 gray-900 (`titleXsmall`), inactive Medium 14 gray-500 (`label`). No underline and no hairline. Order: ALL · SINGLES · SEALED · COLLECTORS. EVENTS is gone.
- Body: empty while the field is empty (`renderFieldActive` only renders rows when `phase === 'typing'`). There are no RECENT or TRENDING lists.
- Bottom fade: in tab mode the pager's `TabBarBackdrop` draws Figma's 95pt white→clear fade with a 4px blur.

**Differences**

| Element | Figma | Code (file:line) | Severity | Fix |
|---|---|---|---|---|
| Field flare glyph | `flare`: one 4-point star outline, 1pt gradient stroke on a 20 grid (asset 97a1885c) | `EkalightAiFlare`: star plus a top-right spark (Social's 6597:3481). `search-screen.tsx:520` | minor | Call site: use `EkalightAiSparkle size={20}` (the single outlined star, 6430:11314), or add an outline-star glyph. Same fix on Home (`home-screen.tsx:144`) |
| Bubble glyph stroke (back and filter) | 1.5 on a 24 grid | 2 (`glassNavBubbleGlyphStrokeWidth`, `glass-nav-bubble.tsx:49`) | nit | Token. A deliberate app-wide choice (the comment explains SF-Symbol ink parity). Leave it unless the owner wants thinner glyphs |
| First rail label | "All" (mixed case) | "ALL" (`uppercase`, :576) | nit | None. Treat it as a designer slip, as recommended in v1 |
| Field shadow, non-glass fallback only (iOS < 26) | Fill + Shadow: 0 8 15 rgba(0,0,0,.02) plus a 0.5pt #E8E8E8 rim | `shadows.glassPill`: 0 8 20 at 0.15 opacity (`tokens.ts:373`) | nit | Token. Only visible where Liquid Glass is unavailable |

---

## Frame 7021:19498: SEARCH, filter sheet over the focused field

**Maps to:** the header above, plus `CatalogSearchFilterSheet` in `InsightsBottomSheet`.

**Matches ✓**
- The sheet can be opened while the field is focused. The filter bubble stays visible, and `openFilters` dismisses the keyboard first (:457-460).
- Scrim `rgba(0,0,0,0.4)` (`insights-bottom-sheet.tsx` backdrop) = Figma Overlay 7021:19638.
- The sheet content is covered under 6808:13145 below.
- This frame's header (bare 16×24 chevron, white pill with a #FEE333 stroke and 0/0/20 10% shadow, "SEARCH  CARDS, COLLECTORS", no flare) is the **older variant**. 7021:18626 and 6986:16991 supersede it, and the code correctly follows the newer one. No change.

**Differences**

| Element | Figma | Code | Severity | Fix |
|---|---|---|---|---|
| Sheet title | "SEARCH FILTER" (here and in the Default and Ungraded variants). The Graded variant says "FILTER" | "FILTER" (`catalog-search-filter-sheet.tsx:215`) | minor | Copy. Ask the owner which one; Figma disagrees with itself |
| Sheet height | Fixed, top at y=80 (772pt sheet) | Content-sized, capped at window − top inset − 200 (:237) | nit | None needed. The sheet only grows as tall as its content |

---

## Frame 6986:16991: SEARCH, TYPING "Gen"

**Maps to:** `search-screen.tsx` `renderFieldActive` (phase `typing`), `CardSuggestionRow` (:1057), and the DS `SearchSuggestionRow`.

**Matches ✓**
- The header and rail are as in 7021:18626. The typed "Gen" is Medium 14 gray-900.
- The list starts 24 under the rail (`fieldActive.paddingTop = spacing.lg`, :1241), with rows 20 apart (`gap: spacing.md`) on the 16 gutter.
- Order: card rows, a rule, then collector rows. ALL shows 5 card rows (`MIXED_CARD_SUGGESTIONS`) and 6 collectors (`MIXED_PEOPLE_SUGGESTIONS`), exactly as drawn. The rail narrows the list (SINGLES = cards, COLLECTORS = people, SEALED = a live sealed search).
- Rule: 1pt gray-200 across the full content width, with 20 above and below (it is a sibling in the 20-gap column). Figma's Line 12 is stroke #E8E8E8 at 1pt.
- Card art: `CardThumbnail size="xs"` = 32×45 (Figma 32×44.8).
- Avatar: 32 (`SUGGESTION_AVATAR`).
- Row: leading art, 8 gap (`spacing.xxs`), then a text column and a trailing chevron. No fill or padding.
- Title: Medium 14 (`typography.label`), one line. Card title copy "Name · # · Set" (`suggestionTitle`, :153).
- Subtitle: Regular 12 (`typography.overline`) gray-500. The card price is USD only (`usdPrice`, :158).
- Chevron: 20pt `NavArrowRight`, stroke 1.5 on the 24 grid = 1.25 visual (Figma 1.25 on a 20 grid), gray-900.
- Collector title gray-900 and a 4pt title→subtitle gap, as drawn.
- A tap opens the card or profile (`openResult` / `openProfile`), not a query commit.

**Differences**

| Element | Figma | Code (file:line) | Severity | Fix |
|---|---|---|---|---|
| Trailing clear ✕ while typing | Only the flare. No ✕ | A text "✕" (Caption 13 gray-500) before the flare whenever there is text (`search-screen.tsx:507-517`) | visible | **Owner decision pending** (v1 question 6): does the flare replace the ✕, or does ✕ move to `clearButtonMode`? |
| Card row title colour | gray-700 `#4A4A4A` (7021:18225) | gray-900 for every row (`search-suggestion-row.tsx:47`) | minor | Primitive: add a `titleTone` (or `variant="card"`) prop to `SearchSuggestionRow`, and pass gray-700 from `CardSuggestionRow` (:1070). Confirm first: v1 asked whether gray-700 was intentional |
| Card row title→price gap | 6 | 4 (`spacing.xxxs`, `search-suggestion-row.tsx:69`) | nit | Primitive variant, the same prop as above (collector rows are 4 in Figma) |
| Card art corner radius | 2.824 (the scaled image) | 4 (`radii.xs`, `card-thumbnail.tsx:17`) | nit | None. Accepted in v1 |
| Collector subtitle | Two lines always. "JUL 16, 2026" is a copied post-date layer | `@handle`, and **no subtitle** when the profile has no display name (`search-screen.tsx:849`), so those rows are one line and shorter | nit | Copy, intentional (v1 recommendation). Optional: always show `@handle` so row height stays even |

---

## Frame 7127:4064 (NEW): what it is

**Not a Search state.** It is a near-exact **duplicate of Home → OVERVIEW 7104:36581**. It has the same layer tree, sizes and copy, and only the node ids differ. Its frame is also named "SEARCH" because it was copied. Contents:

- **Header:** a 301×44 AI search pill ("SEARCH  CARDS, COLLECTORS", 20pt search glyph, 20pt flare, glass with the gradient ring), 16 from a 44pt glass **bell** bubble.
- **Tabs:** an underline rail, OVERVIEW · SOCIAL · CARD SHOWS (Caption 13, 2pt underline, 0.5pt gray-300 hairline, radius-20 top lip).
- **Collection band:** a gray-50 band (8 padding) holding a white radius-8 card (1pt gray-100 border, 295 tall). Inside: "MAIN COLLECTION ⌄", $17,400.47 in Bold 29, an eye chip, a green +$3.99 (3.20%), the 7D 1M 3M 1Y ALL chips (ALL selected gray-100) with a purple area chart, and ↗.
- **TRENDING CARDS:** a 2-up grid of flush white tiles on gray-50, with VIEW ALL.
- **SEALED 1.2K:** a 2×2 gray-50 radius-8 grid.
- **UPCOMING SHOWS:** a rail of 316-wide event cards.
- **Tab bar:** HOME · SCAN · CHAT · PROFILE (the `new_tab_layout` set).

**Mapped against code:** `features/home/screens/home-screen.tsx` and `pages/overview-page.tsx`, which already cite 7104:36581.
- Header ✓: `SearchEntryPill variant="ai"` with `flex: 1` and a 16 gap (`spacing.sm`, home-screen.tsx:194) to the `BadgedBubble` bell. 393 − 32 − 16 − 44 = 301, as drawn.
- Placeholder copy: owner decision.
- Flare: the same glyph-shape difference as above (`home-screen.tsx:144`, `EkalightAiFlare`).

The body sections belong to the Home audit (home-tabs). Nothing in this frame is new relative to 7104:36581. **Recommend** asking the designer whether 7127:4064 is a work copy that can be deleted or should be registered as the current OVERVIEW frame. If it replaces 7104:36581, update the `design-map.json` and code comments.

---

## Frame 6808:13145: Footer-modal-expanded (filter sheet)

Variants: Default 6808:13144 (no selection, CONFIRM disabled), Variant2 6808:13146 (Ungraded), Variant3 6808:13333 (Graded).
**Maps to:** `catalog-search-filter-sheet.tsx` in `InsightsBottomSheet`.

**Matches ✓**
- Sheet shell: white, top radius 20 (`radii.sheet`), and a 36×4 gray-200 radius-2 handle 10 from the top.
- Header: CANCEL · title · RESET on the 16 gutter, 28 from the sheet top (10 + 4 + 14 `headerRow.marginTop`). All three are SemiBold 13 (`labelStrong`): gray-600 / gray-900 / gray-600.
- Body: 32 under the header (`paddingTop: spacing.xxl`). Sections are 40 apart (`gap: spacing.xxxl`), each title 8 above its content.
- Section titles: Medium 13 gray-900 (`captionMedium`).
- Option chips (`PillButton tone="secondary" size="xs" labelRole="overline"`): gray-50 fill, selected gray-900 with a white label, radius 8, 12/7 padding, no minimum height, Regular 12 caps, 8 gaps with wrapping.
- SORT BY copy and order: PRICE: LOW TO HIGH, PRICE: HIGH TO LOW, TRENDING, NEWEST. Tapping the selected chip clears it.
- LANGUAGE: two chips, ENGLISH and JAPANESE. None selected means all.
- CONDITION: `SegmentedControl tone="muted" size="sm"`. Gray-100 track with 4 padding and radius 8. White selected segment with radius 6. Segments 8/6 padding. Labels 13 gray-900: SemiBold when selected, Regular otherwise (as in the instances).
- Check rows: 20pt `Checkbox variant="dark"` (radius 5, gray-300 border, gray-900 fill with a white check), a 6 gap, then a Caption 13 gray-700 label. Rows 36 apart (20 + 16).
- Graded: SELECT ALL, then each grader. A checked grader shows its grade chips 16 below, inset 26 (20 + 6), 44 wide, Caption 13, 8 apart, then 24 to the next grader (16 + 8 `gradeChips.paddingBottom`). Grade copy is 10 / 9.5 / 9 / 8.5 / 8 / ≤7.
- PRICE: title 16 above the fields (`spacing.sm`). MIN and MAX underline fields have a 0.5pt gray-400 rule. Placeholders are "$0" / "ANY" in gray-400, and the value is gray-900. The dash is 12×1 gray-700 with 16 either side.
- CONFIRM: full width, 32 tall, radius 8, Medium 14 (`Button size="xs" shape="rounded" variant="dark"`). Gray-900 with a white label when enabled. Gray-200 with a gray-500 label when disabled (owner decision; `button.tsx` flat disabled). It is disabled until the draft differs from the applied filters.
- Intentional deviations (design-map): a RARITY row under the game chips, and TAG hidden.

**Differences**

| Element | Figma | Code (file:line) | Severity | Fix |
|---|---|---|---|---|
| MIN/MAX eyebrow colour | gray-500 `#A0A0A0` (I6808:13211;216:147) | `#4D4F57`: `TextField` renders the label with `typography.overline`, whose colour is `textSecondary` (`text-field.tsx:70`, token `tokens.ts:115/534`) | **visible** | Primitive: give `TextField`'s eyebrow `color: gray500` (Figma 216:147 is gray-500 on every field). Check other `TextField label=` users first. Size and weight stay Regular 12 (owner) |
| Grade chip height | 30 (13pt label, 7/12 padding) | ≈33: `size="sm"` keeps the 32 minimum height and 8 vertical padding with the 17pt Caption line (`catalog-search-filter-sheet.tsx:187`) | minor | Call site: `size="xs"` for grade chips too (keep `labelRole="caption"` and `minWidth={44}`). That gives ≈31 |
| Sheet title | "SEARCH FILTER" (Default, Ungraded); "FILTER" (Graded) | "FILTER" (:215) | minor | Copy, owner pick (same row as 7021:19498) |
| CATEGORY chip copy | POKEMON · ONE PIECE · LORCANA · RIFTBOUND · MAGIC THE GATHERING · GUNDAM | From `gameDisplayName`: POKÉMON · ONE PIECE · **DISNEY LORCANA** · RIFTBOUND · GUNDAM (no MTG; `CARD_GAMES` has no Magic). `:255`, `api-client types.ts:921-975` | minor | Data/copy. MTG absent is correct (no catalog). Decide whether the filter should use short chip names (LORCANA) and keep the accent on POKÉMON |
| Condition list | NEAR MINT, MODERATELY PLAYED, LIGHTLY PLAYED, DAMAGED (no HP; MP before LP) | NM, LP, MP, HP, DMG (`CATALOG_RAW_CONDITIONS`, `types.ts:1306`) | minor | Known deviation (v1 recommended keeping the industry ladder plus HP). Still needs owner confirmation |
| Option chip height | ≈29 (Regular 12 at "normal" leading ≈15) | ≈30 (overline lineHeight 16 + 14) | nit | Token line height. The same 1pt-per-line drift design-map already notes |
| Segmented control → checklist | 18 | 16 (group gap 8 + `conditionList.marginTop` 8, :394) | nit | Call site: `marginTop: 10` (off-scale) or accept it |
| Checkbox stroke | 1.25 | 1.5 (`checkbox.tsx:62`) | nit | Primitive. Cosmetic |
| LANGUAGE in the Default state | Absent (only Ungraded and Graded draw it) | Always shown | nit | Likely a Figma omission. Confirm |
| Price value position | Eyebrow inside the 48 box (bottom at 14), value centred at y 33.5 | Eyebrow above a 24pt box with an 8 gap (`fieldWrap`, `priceInput.minHeight = 24`), value centred ≈ y 36 | nit | None (≈2.5pt). Total height 48 matches |
| Footer spacing | 78pt white footer: CONFIRM 10 from its top; content→CONFIRM ≈34; CONFIRM→bottom 36 | Body `paddingBottom` 40, then CONFIRM, then `max(insets.bottom,16)+8` (≈42 on Face ID phones) | nit | None, or trim the body `paddingBottom` to 34 |

---

## Frame 6797:11921: Grading Filter

**Maps to:** `SegmentedControl tone="muted" size="sm"` (`segmented-control.tsx`).

**Matches ✓:** 361 full width. Gray-100 track with 4 padding, radius 8, `overflow: clip`. White selected segment with radius 6. Equal-width segments with 8/6 padding. Centred 13pt gray-900 labels. ALL / UNGRADED / GRADED copy and order.

| Element | Figma | Code | Severity | Fix |
|---|---|---|---|---|
| Selected label weight | Master: Regular 13 on every segment. Sheet instances: SemiBold 13 selected (the Graded instance bolds the wrong segment) | SemiBold selected (`labelStrong`), Regular otherwise (segmented-control.tsx:93-94) | nit | None. The code follows the instances; the master is the outlier |

---

## Not in these frames (left alone)

- SEALED suggestion rows (name and price only) and the `InlineLoader` while suggestions load. Neither is drawn.
- `search-entry-pill.tsx` still has its own private `GradientRing` (:179) alongside the shared `components/gradient-ring.tsx` that `SearchField` uses. It looks identical today. Consolidate it the next time either changes, so the two rings can't drift.
- `design-map.json` still registers only the 6813:* Search flow. Add 7021:18626 (focused), 6986:16991 (typing), 7021:19498 and 6808:13145 to the `Search` entry, and decide what 7127:4064 is (see above).
