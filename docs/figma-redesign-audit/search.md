# Figma redesign audit: Search + filters

Read-only audit, 2026-12-05. Figma file `XRUD89H31ESUrvf9fGMtjW` (Spotlight-App).
This audit is read-only: no code was changed.

## Code these frames touch

| Area | File |
|---|---|
| Search screen (tab + sheet), header row, phases LANDING / FOCUSED / TYPING / RESULTS | `apps/spotlight-rn/src/features/catalog/screens/search-screen.tsx` |
| Navigation wiring | `apps/spotlight-rn/src/features/catalog/search-surface.tsx` |
| Filter sheet | `apps/spotlight-rn/src/features/catalog/components/catalog-search-filter-sheet.tsx` |
| Filter model, labels, order | `apps/spotlight-rn/src/features/catalog/search-filters.ts`, `packages/api-client/src/spotlight/types.ts:1304-1310` |
| Collector row (mixed results) | `apps/spotlight-rn/src/features/catalog/components/search-person-row.tsx` |
| Primitives | `packages/design-system/src/components/{search-field,search-entry-pill,page-tabs,segmented-control,pill-button,checkbox,text-field,button,glass-nav-bubble}.tsx`, `apps/spotlight-rn/src/components/chrome-back-button.tsx`, `apps/spotlight-rn/src/components/ekalight-ai-glyph.tsx` |
| Tokens | `packages/design-system/src/tokens.ts` |

`design-map.json` has `SearchCards` (6642:12483), `SearchPeople` (6642:14400) and `SearchFilters` (6813:15189, sheet states 6808:13144/13146/13333). None of the 7021:* / 6986:* frames are registered yet.

---

## Frame 1: 7021:18626 "SEARCH" (field focused, keyboard up, empty)

**Maps to:** `search-screen.tsx`, phase `focused` (`renderHeader` + `renderFieldActive`).

**What it shows:** A new header row: a 44pt glass back bubble, a 44pt pill search field with the Ekalight AI gradient border, a search glyph, the Light 13 gray-500 placeholder "SEARCH", and the AI flare glyph on the right, then a 44pt glass filter bubble. All three are 16 apart. Under the header, 24pt down, is a text-only category rail: **All** (SemiBold 14 gray-900), then **SINGLES**, **SEALED** and **COLLECTORS** (Medium 14 gray-500), 16 apart, with no underline. Below that, the page is blank until the keyboard: there are no RECENT or TRENDING searches. A 95pt white gradient fade with a 4pt blur sits at the bottom.

**Changes (priority order):**

1. **Search field shell: new `ai` look for the real input.** In `search-screen.tsx`, `<SearchField size="collection" surface="muted">` must change.
   - Design: 44pt tall, full pill radius, glass fill (same "Fill + Shadow" as the bubbles), 1pt `gradients.ekalightAi` ring, 10pt padding, 8pt glyph gap, 20pt search glyph, trailing 20pt flare.
   - Current: 40pt (`searchFieldCollectionHeight`), radius 8 (`radii.sm`), gray muted fill, 12pt padding, no ring, no flare.
   - Reuse: `SearchEntryPill variant="ai"` already draws this ring (`GradientRing`, Figma 6977:9951), but it is a button, not an input. Lift `GradientRing` into a shared primitive and add `SearchField size="pill"` or `variant="ai"`, 44pt to match `glassNavBubbleSizes.medium`. Reuse `EkalightAiFlare`/`EkalightAiSparkle` for the flare, at 20pt instead of the default 22. Document the variant in `packages/design-system/README.md`.
2. **Back control: a glass bubble on iOS too.**
   - Design: 44pt glass circle with a 24pt nav-arrow-left (Button Group 7037:20567).
   - Current: iOS draws a bare `NavArrowLeft` and only Android uses `ChromeBackButton`.
   - Fix: use `ChromeBackButton` on both platforms. Note that the older sibling frame 7021:19498 still draws the bare chevron, so confirm with the owner.
3. **Filter button: a 44pt glass circle, and it stays visible while the field is focused.**
   - Design: `GlassNavBubble` medium with a 24pt filter-list glyph, shown in the FOCUSED and TYPING states as well.
   - Current: `IconButton shape="rounded"` 40pt, `variant="hairline"`, 20pt glyph at stroke 1.25. It is hidden while `fieldActive` (the `{fieldActive ? null : ...}` branch).
   - Keep the filters-on state (dark fill plus `CountBadge`), which the new frames don't draw. Decide whether a dark glass bubble is wanted for it.
4. **Header gap.** `styles.searchRow.gap` is `spacing.xxs` (8). The design uses 16 (`spacing.sm`).
5. **Category rail on the FOCUSED and TYPING states, with new tabs.** The `PageTabs` rail only renders in `phase === 'results'`, using `variant="underline"` and the tabs Cards / Sealed / Collectors / Events.
   - Design: All / SINGLES / SEALED / COLLECTORS, no underline and no hairline (`indicator="none"` exists), 16 word-to-word, 24 under the field (current `tabsUnderField` = 12).
   - Copy: add **ALL**, rename **Cards → SINGLES**, and **EVENTS is absent**. "All" is mixed case while the rest are caps, which looks like a designer slip. Recommend ALL.
6. **PageTabs label weights (token mismatch).** `page-tabs.tsx` draws the active tab as `bodyMedium` (Medium 14) and inactive tabs as `body` (Regular 14) in gray-600.
   - Design: active SemiBold 14 gray-900 (= `typography.titleXsmall`), inactive Medium 14 gray-500 (= `typography.label`).
   - Fix: add a PageTabs `labelSize`/weight option, or align the `indicator="none"` treatment. Check Social 6597:3462 first: if Social uses the same rail, fix it in the primitive.
7. **FOCUSED body is empty in the design.** `renderFieldActive` shows RECENT SEARCHES and TRENDING SEARCHES (`renderSearchLists`). Removing them is a product decision (see open questions). If kept, nothing in this frame specifies them.
8. **Placeholder copy.** Current: `PLACEHOLDER = 'Search cards, people, shows'`, uppercased. The design says "SEARCH" here and "SEARCH  CARDS, COLLECTORS" in 7021:19498 (with a double space). Recommend "Search cards, collectors" (shows dropped, to match EVENTS leaving the rail).
9. **Clear ✕ vs flare.** The design's trailing slot is the AI flare and there is no ✕ (TYPING shows the flare too). Current: a text "✕" while text is present. Decide whether the flare replaces the ✕, sits next to it, or the ✕ moves to iOS `clearButtonMode`.
10. **Bottom fade.** A 95pt white→transparent gradient (`rgba(255,255,255,0.7)`, 4pt blur) sits over the bottom. Check whether the tab-pager chrome already draws this. It is low priority.

Already matches: the placeholder type (Light 13 gray-500 = `typography.placeholder`, via `uppercasePlaceholder`), the typed text (Medium 14 = `typography.label`), and the 16 gutter.

---

## Frame 2: 7021:19498 "SEARCH" (filter sheet open over the focused field)

**Maps to:** `search-screen.tsx` (header) plus `catalog-search-filter-sheet.tsx` (instance 7037:20957 = Footer-modal-expanded, UNGRADED variant).

**What it shows:** The same screen with the keyboard and a scrim, and the filter sheet presented from y=80. The header under the scrim is an **older** variant: a bare 16×24 chevron, a 40pt white pill with a #FEE333 1pt stroke and a 20pt/10% shadow, the "SEARCH  CARDS, COLLECTORS" placeholder, no flare, and the 44pt glass filter bubble.

**Changes:**
1. **The sheet opens while the field is focused.** Today the filter button is hidden in FOCUSED/TYPING, so this path is unreachable. It is covered by Frame 1 item 3. When opening, dismiss the keyboard (already done with `Keyboard.dismiss()`).
2. Treat this frame's header as superseded by 7021:18626 (glass back bubble, flare). Confirm with the owner (open question 1).
3. The sheet content is covered under Frame 4.

Effort is mostly absorbed by Frames 1 and 4.

---

## Frame 3: 6986:16991 "SEARCH" (TYPING: "Gen")

**Maps to:** `search-screen.tsx`, phase `typing` (`renderFieldActive`, `suggestions` memo ~L455-465, `live = useCatalogCardSearch(...)` L270).

**What it shows:** The header from Frame 1 with "Gen" typed (Medium 14 gray-900) and the flare on the right. The category rail is shown with All selected. Then a **rich mixed suggestion list**, starting 24 under the rail, with rows 20 apart:
- 5 **card rows**: a 32×44.8 card image (radius ≈2.8), 8 gap, title `Gengar · 193/162 · Perfect Order` (Medium 14 **gray-700**, one line), 6 gap, price `$1,200` (Regular 12 gray-500), and a 20pt nav-arrow-right at the far right.
- A full-width hairline (20 above and below).
- 6 **collector rows**: a 32 circular avatar, 8 gap, name `Gengar Collector` (Medium 14 **gray-900**), 4 gap, `JUL 16, 2026` (Regular 12 gray-500), and a 20pt chevron.
- No RECENT or TRENDING lists.

**Changes (priority order):**
1. **Replace the text-only suggestions with typed rows.**
   - Current: `suggestions` is a string list (recent + trending + `live.results` names) rendered as `chatBody` (Regular 15) gray-900 text plus a chevron, gap 20 (`spacing.md`).
   - Design: card rows built from `live.results` (`CatalogSearchResult` already carries the name, number, set name, small image and market price). A tap opens the card (`openResult` / `onOpenCard`), not a query commit.
   - Price: USD only, hidden otherwise. Reuse `formatCurrency`, as the landing grid does.
2. **Collector suggestions while typing (new data).** These need `usePeopleSearch(text, ...)` (from `features/profile/hooks/use-people-search`) to run on the live text, debounced, with a limit of about 6. A tap goes to `onOpenProfile`.
   - The subtitle copy "JUL 16, 2026" comes from a layer named "Post date duplicate", so it is likely a copy-paste. Recommend `@handle` (what `SearchPersonRow` shows) unless the owner wants member-since.
3. **New row components.** Two options:
   - Add a compact **`SearchSuggestionRow`** in `features/catalog/components/`, or a DS `ListRow` size: leading slot 32 wide, title `typography.label`, subtitle `typography.overline` (Regular 12) in gray-500, 8 gap, trailing 20pt `NavArrowRight`, no padding or fill.
   - Or extend `ListRow`. Its current metrics are 64 min height, 14/12 padding and 12 gap, which is too heavy, so it would need a `density="compact"`.
   - Card art: `CardThumbnail` sizes are 44×60 / 58×78 / 74×100, with none at 32×45. Add `size="xs"` (32×45, radius 4 = `radii.xs`). Figma's 2.824 radius is a scaled-down image, so 4 is fine; confirm.
   - Avatar: `Avatar size={32}` (currently 40 in `SearchPersonRow`).
4. **Title color mismatch inside the design.** Card titles are gray-700 and collector names are gray-900. Recommend gray-900 for both, or ask (open question).
5. **Order within the ALL tab.** The design puts cards first, then the rule, then collectors. RESULTS currently shows COLLECTORS → SETS → CARDS in the mixed CARDS search (owner 2026-11-24, `search-screen.tsx` mixed section). Confirm whether TYPING should differ from RESULTS, and whether SETS appear in suggestions.
6. **The tab rail filters suggestions.** SINGLES = card rows only, SEALED = sealed live search (needs the `useSealedRail`/sealed query on the live text), COLLECTORS = people only.
7. Remove `renderSearchLists()` from TYPING (it currently renders under a divider) if the owner confirms.
8. Spacing: list paddingTop 24 under the rail (`spacing.lg`; current TYPING paddingTop is `spacing.sm`), with a 20 row gap (`spacing.md`, already used).

---

## Frame 4: 6808:13145 "Footer-modal-expanded" (filter sheet: Default 6808:13144 / Ungraded 6808:13146 / Graded 6808:13333)

**Maps to:** `catalog-search-filter-sheet.tsx` (inside `InsightsBottomSheet`), model in `search-filters.ts`.

**What it shows:** A white sheet with radius 20 and a 36×4 gray-200 handle. The header reads CANCEL · FILTER · RESET (SemiBold 13; gray-600 / gray-900 / gray-600). Sections are 40 apart, each with a Medium 13 title 8 above its content:
- **SORT BY** chips: PRICE: LOW TO HIGH, PRICE: HIGH TO LOW, TRENDING, NEWEST.
- **CATEGORY** chips: POKEMON, ONE PIECE, LORCANA, RIFTBOUND, MAGIC THE GATHERING, GUNDAM.
- **LANGUAGE** chips: ENGLISH, JAPANESE. This section is absent in the Default state.
- **CONDITION**: an ALL / UNGRADED / GRADED segmented control. UNGRADED shows checkbox rows SELECT ALL, NEAR MINT, MODERATELY PLAYED, LIGHTLY PLAYED, DAMAGED. GRADED shows SELECT ALL, then PSA with grade chips 10 / 9.5 / 9 / 8.5 / 8 / ≤7 (44 wide, inset 26), then CGC, BGS and TAG.
- **PRICE**: MIN and MAX underline fields, with an em-dash between.
- **CONFIRM**: full width, 32 tall, radius 8. When disabled it is gray-200 with a gray-500 label; when enabled it is gray-900 with a white label.

Chips are a gray-50 fill (selected: gray-900 with white text), radius 8, 12/7 padding, Regular **12** labels. Grade chips use 13.

**Already matching:** the header row (`labelStrong` = SemiBold 13, colors), the 40 section gap (`spacing.xxxl`), title→content 8, chip colors (`PillButton tone="secondary"`), radius 8, 12 horizontal padding, the segmented control shell (`SegmentedControl tone="muted" size="sm"`: gray-100 track, p4, radius 8/6, 8/6 segment padding), the dark checkbox (20pt, radius 5), the 44-wide grade chips inset 26, the price fields (underline, gray-400 rule, 48 high), the 12pt dash, the 32pt CONFIRM (`Button size="xs" shape="rounded" variant="dark"`), the 32 body top pad, and SORT/CATEGORY copy. `design-map.json` notes that the owner keeps RARITY as a second CATEGORY row and hides TAG. Both of those are intentional deviations.

**Changes (priority order):**
1. **Section titles: 13, not 14.** `labelStyle = theme.typography.label` (Medium 14). Figma uses "Caption-medium" Medium 13, which is `typography.captionMedium`. This is a call-site fix: the token exists.
2. **Chip label size.**
   - Sort, category, language and rarity chips: `labelRole="caption"` gives Regular 13, but Figma has Regular 12 (`typography.overline`). PillButton only offers `'label' | 'caption'`, so add `labelRole="overline"` (or `'small'`) to `PillButton`.
   - Grade chips stay at 13. One Figma chip (TRENDING in the Graded variant, 7037:21051) is 13, which is a designer slip.
3. **Chip height.** The PillButton filter shell has `minHeight: 32` and 8 vertical padding. Figma has 7 vertical padding and no min height (≈29–30pt tall). This needs a `size="sm"` variant without `minHeight`, or 7/auto padding for the borderless small chip. Low risk, but it changes every `tone="secondary" size="sm"` chip, so diff the other users (Collection filter chips, etc.).
4. **Checkbox row labels.** Current: `typography.chatBody` (Regular 15) gray-700. Figma: Caption Regular 13 gray-700, which is `typography.caption`.
5. **LANGUAGE: chips, not a segmented control.** Current: `SegmentedControl` ALL / ENGLISH / JAPANESE.
   - Design: two `secondary` chips, ENGLISH and JAPANESE. In the frames ENGLISH is selected and none-selected presumably means all. This matches the single-select-toggle behavior of the sort chips: tap the selected chip to clear it.
   - The Default state has **no LANGUAGE section**. Ask whether LANGUAGE only appears once a category is picked, or whether it was missing from that variant (open question).
6. **Condition list order and contents.**
   - Figma: NEAR MINT, MODERATELY PLAYED, LIGHTLY PLAYED, DAMAGED (no HEAVILY PLAYED, and MP before LP).
   - Code: `CATALOG_RAW_CONDITIONS = ['NM','LP','MP','HP','DMG']`.
   - Recommend keeping code order (NM > LP > MP > HP > DMG is the industry ladder) and HP. Treat Figma as a slip, but confirm.
7. **Spacing: segmented control → checklist 18 in Figma.** Code is 16 (group gap 8 + `conditionList.marginTop` 8). 2pt; optional.
8. **Disabled CONFIRM look (primitive/token mismatch).**
   - Figma here: gray-200 fill with a gray-500 label.
   - `Button` flat disabled: gray-400 fill with a white label (Figma 3147:10840).
   - The two Figma specs conflict. If this is the new standard, change the disabled tokens in `button.tsx` (a global fix). Otherwise add a `disabledAppearance="muted"` option. Owner decision.
9. **Price field typography (token mismatches).** Recommend flagging items (a) and (b) to the designer rather than changing the `body`/`overline` tokens, which are used app-wide.
   - (a) The MIN/MAX eyebrow is Figma "Overline" = **Medium 11 / 1.3**. `TextField` uses `typography.overline` = **Regular 12/16**. Figma's library has two different "Overline" definitions: in Frame 3 it is Regular 12.
   - (b) The value and placeholder are Figma "Body" = **Regular 15**. `TextField` uses `typography.body` = **Regular 14/18**. `chatBody` is Regular 15.
10. **Checkbox stroke.** Figma 1.25pt and `checkbox.tsx` 1.5pt. Cosmetic; flag only.
11. **Footer.** Figma uses a 78pt white footer with CONFIRM 10 from its top. Verify on device against `InsightsBottomSheet` bottom inset. No change expected.

---

## Frame 5: 6797:11921 "Grading Filter" (ALL / UNGRADED / GRADED component)

**Maps to:** `SegmentedControl tone="muted" size="sm"` (`packages/design-system/src/components/segmented-control.tsx`), used for CONDITION in `catalog-search-filter-sheet.tsx`.

**What it shows:** A 361-wide gray-100 track, 4pt padding, radius 8. The selected segment is white, radius 6, with 8/6 padding. Labels are 13 caps in gray-900.

**Status: matches structurally.** The only question is label weight:
- The **component master** draws every label, selected included, as Caption **Regular** 13.
- The **instances** in the sheet draw the selected label as **SemiBold** 13 (Default: "ALL").
- Code follows the instances: `labelStrong` when selected, `caption` otherwise (Figma 6876:4274).
- The Graded instance (6808:13333) is internally inconsistent: GRADED has the white pill but **UNGRADED** is the SemiBold label. This is a Figma override bug.

No code change unless the owner says the master (all Regular) is right.

---

## Summary

### Effort

| Frame | Effort | Why |
|---|---|---|
| 7021:18626 Focused header + rail | **M** | New SearchField AI/pill variant (shared gradient ring), glass back/filter bubbles, rail moved into FOCUSED/TYPING with new tab set (ALL, SINGLES), PageTabs weight option, test updates (`search-screen` tests, design bundle) |
| 7021:19498 Sheet over focused field | **S** | Falls out of 18626 (filter visible while focused) + Frame 4 |
| 6986:16991 Typing suggestions | **M–L** | New compact suggestion row + 32pt thumbnail size, live people search while typing, per-tab filtering of suggestions (incl. sealed), tap-through to card/profile instead of query commit, analytics `submitSource` updates |
| 6808:13145 Filter sheet | **S–M** | Typography call-site fixes, LANGUAGE → chips, PillButton overline label + chip height, disabled CONFIRM decision |
| 6797:11921 Grading Filter | **S** (likely none) | Weight question only |

### New components or variants needed
- `SearchField` **AI pill variant**: 44pt, pill radius, glass/white fill, `gradients.ekalightAi` 1pt ring, trailing flare slot. Extract `GradientRing` from `search-entry-pill.tsx` into a shared DS piece so both use it.
- **`SearchSuggestionRow`** (compact list row: 32 leading slot, label + overline subtitle, trailing chevron), or a `ListRow` compact density.
- `CardThumbnail size="xs"` (32×45, radius 4).
- `PillButton labelRole="overline"` (Regular 12), and a chip size without the 32 min height (7pt vertical padding).
- `PageTabs` option for SemiBold-active / Medium-gray-500-inactive labels on the `indicator="none"` rail.
- Possibly `Button disabledAppearance="muted"` (gray-200 / gray-500).

### Token changes (fix tokens, not call sites, only once confirmed)
- No colour, spacing or radius token is wrong: every value maps to the existing gray scale, `spacing`, `radii.sm`/`sheet`, and `gradients.ekalightAi`.
- Typography conflicts to resolve with the designer before touching tokens:
  - Figma "Overline" is defined twice: Regular 12 (search rows) and Medium 11 / 1.3 (sheet MIN/MAX). The token is Regular 12.
  - Figma "Body" = Regular 15, but token `body` = Regular 14 (`chatBody` is the 15).
- Disabled filled-button tokens: Figma has two specs (gray-400/white vs gray-200/gray-500).
- After implementation, add `design-map.json` entries for 7021:18626 (Search focused), 6986:16991 (Search typing), and 7021:19498, and repoint `SearchFilters` at 6808:13145.

### Open questions for the owner
1. **Header variant:** 7021:18626/6986:16991 (glass back bubble, glass field, flare) vs 7021:19498 (bare chevron, white field with shadow, no flare). Which is current? Recommend the first.
2. **Tabs:** the design is ALL · SINGLES · SEALED · COLLECTORS with no EVENTS. Is EVENTS (and "shows" in the placeholder) leaving Search? Should the rail also replace the RESULTS underline rail, so one rail is used across FOCUSED, TYPING and RESULTS?
3. **RECENT and TRENDING searches** are absent from the FOCUSED and TYPING frames. Are they removed, or did the frame just omit them?
4. **AI flare in the field:** what does tapping it do (open Ask Ekalight with the typed text, like `AskEkalightRow`)? Does it replace the clear ✕?
5. **Collector row subtitle:** "JUL 16, 2026" is a post-date layer. Use @handle instead? And should card titles be gray-700 (as drawn) or gray-900 like collector names?
6. **TYPING order:** cards then collectors (design) vs collectors → sets → cards (current RESULTS). Do SETS appear in suggestions?
7. **LANGUAGE:** chips (design) vs ALL/EN/JP segmented (code). Why is it missing from the Default sheet state?
8. **Condition list:** Figma drops HEAVILY PLAYED and puts MP before LP. Keep HP and the NM→DMG ladder?
9. **Disabled CONFIRM:** a new global disabled look (gray-200/gray-500) or a sheet-only treatment?
10. **Grading Filter selected weight:** SemiBold (instances, current code) or Regular (component master)?
