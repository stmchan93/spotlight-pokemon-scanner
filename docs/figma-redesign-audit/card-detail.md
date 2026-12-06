# Card Detail (PDP) — Figma redesign audit

Audit date: 2026-12-05 · Read-only (no code changed) · Figma file `XRUD89H31ESUrvf9fGMtjW` (Spotlight-App)

Frames audited (all layer-named "Graded", Gengar, owned state, 393 wide):

| Node | What it is |
|---|---|
| 6977:10549 | Full PDP (owned, graded lane on PSA) — the base page |
| 7108:40233 | PDP + **"ADD TO" sheet**: collection list, nothing checked, Watch switch OFF |
| 7108:39826 | Same sheet: "Main collection" checked, Watch switch ON |
| 7096:32574 | **"NEW" sheet** with keyboard, empty name field (placeholder) |
| 7096:34040 | "NEW" sheet with keyboard, name typed ("Gengar Gengar"), floating NAME label |
| 7096:34487 | "ADD TO" sheet after CREATE: new collection on top, checked, "1 CARDS · $90" |

Source of truth today: `design-map.json` → `CardDetail` (reference 6322:8756, synced 2026-11-10).

## The short version

- **The page itself (6977:10549) already matches the app almost exactly.** It has the same layout as the 6322:8756 reference: section order, chart card, option chips, price-trend list, product details, similar cards, header capsule. The real changes are (a) the hero's top-right button and (b) a few type sizes where this file's Figma styles now say 15pt and our tokens say 14pt.
- **The new work is one flow.** A new **grid-plus button** on the hero replaces the watch heart. It opens an **"ADD TO" sheet**: a list of the user's named collections (tap ⊕ to add this card, ✓ shows the collections it's already in), plus a **"WATCH THIS CARD" switch**, which becomes the watchlist's new home on this page. The sheet's **ADD NEW** opens a **"NEW" naming sheet**. **CREATE** makes the collection and drops the card straight into it.
- **Most of the parts already exist.** Named collections (`listCollections` / `createCollection`, `Collection` type), the create-collection form (`CollectionPickerSheet` "create" step, same "Enter Portfolio Name" placeholder), `TextField variant="underline"`, the iconoir `GridPlus` / `PlusCircle` / `CheckCircleSolid` icons, and the watch toggle logic (`handleToggleFavorite`). What's missing: a collection cover image (backend field), a per-collection "is this card in here" lookup, and a shared Switch primitive.

---

## Frame 6977:10549 — full PDP (owned, graded)

**Maps to**
- `apps/spotlight-rn/src/features/cards/screens/card-detail-screen.tsx` (layout, header, footer)
- `apps/spotlight-rn/src/features/cards/components/card-detail-hero.tsx`
- Qty pill: `apps/spotlight-rn/src/features/cards/components/inventory-dropdown.tsx` (`InventoryQtyPill`)
- `apps/spotlight-rn/src/features/cards/components/card-price-chart-section.tsx`
- `apps/spotlight-rn/src/features/cards/components/card-configurator.tsx`
- `apps/spotlight-rn/src/features/cards/components/card-price-trend-list.tsx`
- `apps/spotlight-rn/src/features/cards/components/card-product-details.tsx`
- `apps/spotlight-rn/src/features/cards/components/card-similar-section.tsx` + `packages/design-system/src/components/card-rail-tile.tsx`
- Dev route: `spotlight://dev/price-trend-graded` / `spotlight://dev/card-detail-owned`

**What it shows (top → bottom):** white header (frost back bubble · "Gengar" Title-medium 19/600 · trash+share capsule) → gray/50 hero band (182×254 card art) with a **white 36pt circle, purple `grid-plus` 20pt glyph** at top-right (16/16) → white identity block (Gengar Title-large 23/700; "51/64 · Neo Revelation" and "Jun 10, 2000 · Illus. Yuka Morii" Medium 15 gray/600; "Qty: 1 ▾" pill gray/50, radius 8, box-iso 16 + Regular 12 + chevron 20) → inset white chart card (8pt gutter, radius 12, 300 tall: $17,400.47 Bold 19, ▲ $3.99 (3.20%) SemiBold 14 green/400 + TCGplayer logo, **outlined "PSA 10 ▾" pill**, purple area chart, 1W/1M/3M/1Y with selected 1Y on gray/100 radius 8) → white options+trend section (LANGUAGE/VARIANT/GRADER Medium 14 caps; chips Regular 13, radius 6, px16 py7, selected gray/900, unselected gray/50; PRICE TREND Medium 16 + eBay logo; PSA 10…1 rows 46 tall, label Regular 15 gray/700 136 wide, 62×22 sparkline + price Medium 15 gray/900 in a 168 group, gray/200 dividers) → PRODUCT DETAILS (Medium 16; Bold 15 gray/800 key + Regular 15 gray/600 value, 6 gap) → SIMILAR CARDS (86-wide tiles, 86×120 art r4, name SemiBold 13, meta Regular 12 gray/600, price SemiBold 12; 16 gap) → footer SAVE (purple/500) + CANCEL (outline) 32 tall, radius 8, top radius 20, shadow 0 −1 4 @8%.

### Changes, by priority

| # | What | Where | Design | Current |
|---|---|---|---|---|
| P1 | **Hero top-right button becomes "Add to…"** — grid-plus glyph replaces the watch heart; tap opens the new ADD TO sheet (frames 7108:*). Keep geometry (36pt white circle, right 16 / top 16). | `card-detail-hero.tsx` (`favorite` Pressable + `WatchToggle`), prop `onToggleFavorite` → new `onPressAddTo`; caller at `card-detail-screen.tsx` ~L2918 (`onToggleFavorite={gate(handleToggleFavorite)}`) | iconoir `GridPlus` 20, purple (use `theme.colors.purple500`/brand token; confirm exact token), white bg | `WatchToggle` heart (burst/bounce, filled = brandStrong), a11y "Add to watchlist" |
| P1 | **Watchlist entry point moves into the sheet.** With the heart gone, `handleToggleFavorite` (L1483) needs to be driven by the sheet's WATCH switch. Decide what happens to the `TargetPriceSheet mode="afterWatch"` prompt that follows a watch today (see Open questions). | `card-detail-screen.tsx` L1483, `TargetPriceSheet` ~L3111 | Switch in sheet | Heart toggle on hero |
| P2 | **Type tokens are 1pt short (token fix, not call-site fix).** This file's text styles define **Body = Regular 15** and **Body-medium = Medium 15**. Our tokens say `body` 14/400 and `bodyMedium` 14/500 (comment: "was 15/20"). Affected PDP sites: identity meta lines (`bodyMedium`), price-trend grade label (`body`), trend price (`bodyMedium`), product-details values (`body`). If the Figma library is now 15, **fix `packages/design-system/src/tokens.ts`** (and re-check every consumer: it's app-wide). If only this page should be 15, add/use a named role (e.g. `chatBody` already = 15/400, `postBody` = 15/500 gray800). **Confirm with designer before touching tokens.** | `packages/design-system/src/tokens.ts` L486–500; consumers `card-detail-screen.tsx` (identity), `card-price-trend-list.tsx` L112/L138, `card-product-details.tsx` L113 | 15/400, 15/500 | 14/400, 14/500 |
| P2 | **Chart grade pill style.** Design draws ONE outlined pill "PSA 10 ▾": border gray/300 1px, radius full, px 8 / py 3, Regular **10** gray/900, 8×4 chevron. Code draws up to two **filled gray/100 chips** (grader + grade), Caption 13, radius 8, per the app-wide chip decision (5938:13960). Treat as **designer question, not a fix**: the code comment calls the filled chip app-wide on purpose. | `card-price-chart-section.tsx` L308–340, `styles.chip` L467 | outline / 10pt / full radius, single chip | filled gray/100 / 13pt / r8, grader+grade chips |
| P3 | Qty pill text: design Regular 12 **black** (`#000`). Code `AppText variant="overline"` gray900. Effectively the same (gray900 #1a1a1a). No change. | `inventory-dropdown.tsx` L86–90 | 12/400 #000 | 12/400 gray900 ✓ |
| P3 | Similar-card tile: design tile = 86 wide, gap 16. Code `CARD_RAIL_TILE_WIDTH = 96` (86 art) + `gap: spacing.sm` (16). Effective pitch is 112 vs 102: the design packs tighter, ~4.5 tiles visible vs ~3.9. Only change it if the designer confirms. Was flagged OK in the 6322:9011 sync. | `packages/design-system/src/components/card-rail-tile.tsx` L31 | 86 + 16 | 96 + 16 |
| — | Footer on owned card: design says **SAVE / CANCEL**, app says **UPDATE / CANCEL**. **Keep as-is:** owner decision recorded in `design-map.json` ("footer labels unchanged by user decision"). | `card-detail-screen.tsx` L3400–3430 | SAVE | UPDATE (intentional) |
| — | Already matching: section order and 4px gaps, gray/50 page, chart card inset 8 / radius 12 / 300 tall, range row 1W/1M/3M/1Y + gray/100 selected radius 8, delta SemiBold 14 (`titleXsmall`), price Bold 19 (`detailTitleBold`), TCGplayer logo beside delta, configurator chips (radius 6, px16/py7, caption caps, gray/900 vs gray/50), option headers (`label` Medium 14 gray900 caps), PRICE TREND / PRODUCT DETAILS `headlineMedium`, 62×22 sparkline, row py 12, header back + trash/share frost capsule, Title-medium nav title. |

Notes:
- Mock data quirks to **ignore**: prices "$450.016" (3 decimals), card number "51/64" on the page vs "193/162" in the sheet subtitle, "1 CARDS". The app's formatter is right (2 decimals) and should pluralise "1 CARD".
- Hidden layers in the frame (grade-value strip "Card Info" with Grade Title/Value columns, `hidden="true"`) should **not** be built. Same goes for the POP REPORT note in design-map.

---

## Frame 7108:40233 — "ADD TO" sheet (initial: nothing checked, Watch OFF)

**Maps to:** nothing on the PDP yet. **New component.** The closest existing pieces:
- `apps/spotlight-rn/src/features/portfolio/components/collection-picker-sheet.tsx` (collection list + create form, same header geometry idea: title centred absolutely, side actions)
- Data: `SpotlightRepository.listCollections()` / `createCollection(name)` (`packages/api-client/src/spotlight/repository.ts` L508–514), `Collection` type (`packages/api-client/src/spotlight/types.ts` L759), `createInventoryEntry({ collectionID, … })` (already used by `handleAddItem`, `card-detail-screen.tsx` L2165–2177)
- Watch: `handleToggleFavorite` (`card-detail-screen.tsx` L1483)

**What it shows:** dimmed PDP (overlay rgba(0,0,0,0.2)) + bottom sheet, 510 tall, top radius 38, translucent white glass fill, shadow 0 8 48 @25%, grabber 60×4 #ccc at top 6.
- Header row (22 below sheet top, 38 tall, 16 gutters): left **ADD NEW**, right **DONE** — SemiBold 13 gray/700 (`labelStrong`). Centre: **ADD TO** SemiBold 15 gray/900 (`bodyStrong`) over **"GENGAR · 193/162"** Regular 12 gray/600 (`overline`), 4 gap.
- **COLLECTIONS** section label (84 from top): Medium 13 gray/600 (`captionMedium`).
- Rows from 116, 16 gap, **no per-row dividers**: 35×48 cover thumb (radius 2), 8 gap, name Medium 14 gray/900 (`bodyMedium` at 14, or `label`+gray900), meta "123 CARDS · $10,450.12" Regular 13 gray/600 (`caption`), 6 gap; trailing **plus-circle 20**.
- Full-width rule after the list, then **WATCHLIST** label (`captionMedium`).
- Watch row: the card's own thumb 34×48 r2.4, "WATCH THIS CARD" Medium 14, "PRICE ALERTS WHEN IT MOVES" Regular 12 gray/600, trailing **switch 40×20**, OFF = gray/500 at 50% opacity, white knob.

### Changes, by priority

| # | What | Where |
|---|---|---|
| P1 | **New `AddToCollectionsSheet`** (name it so it doesn't clash with the existing `AddToCollectionSheet` configurator sheet) in `features/cards/components/`. Props: collections, per-collection `contains: boolean`, watch state, onAdd(collectionID), onToggleWatch, onAddNew, onDone, card label. Reuse the slide/drag pattern from `collection-picker-sheet.tsx`. | new file |
| P1 | **Data: which collections already hold this card.** Inventory entries carry `collectionId` (`types.ts` L540), so derive `Set(inventoryEntries.map(e => e.collectionId))` from the entries the PDP already loads. No new endpoint needed if the PDP's entry read is unscoped (cross-collection). Verify `activeCollectionID` scoping doesn't hide other collections' copies. | `card-detail-screen.tsx` (`inventoryEntries`) |
| P1 | **Data: collection cover thumbnail.** `Collection` has no image. Needs a backend field (e.g. `coverImageUrl` = top-valued card's small image; sealed product image allowed, since "Main collection" shows a pack) plus repository normalisation. Fallback when empty: gray/100 35×48 placeholder. | backend `/collections` + `types.ts` L759 + repository L4643 |
| P1 | **⊕ tap = add this card to that collection** with the PDP's live selection (language/variant/grader/condition) at qty 1, via `createInventoryEntry({ collectionID })`. Then flip the row to ✓ and update its count/value optimistically. | `card-detail-screen.tsx` (factor `handleAddItem` so it takes a `collectionID`) |
| P1 | **WATCH switch** drives `handleToggleFavorite`. Copy is "WATCH THIS CARD" / "WATCHLIST": correct per the "Watchlist, never Wishlist" rule. | sheet + L1483 |
| P2 | **Switch primitive.** No DS switch exists. Four screens use RN's `Switch` directly (`account-screen.tsx`, `alert-settings-section.tsx`, `new-post-screen.tsx`, `use-with-ai-screen.tsx`). The design's 40×20 monochrome switch (gray/900 on, gray/500@50% off) is a new `Toggle`/`Switch` primitive in `packages/design-system` (document it in README). The alternative is native `Switch` with `trackColor={{ true: gray900 }}`, which is 51×31 on iOS and won't match the 40×20 spec. Per "native, no hacks": native Switch + track colours is acceptable if the designer accepts the size. | `packages/design-system/src/components/` |
| P2 | Header text roles: side actions are **gray/700 labelStrong**, while `CollectionPickerSheet` uses **purple/500**. Follow the design here; leave the picker alone unless the designer wants them unified. | new sheet |
| P3 | Meta line formatting: "N CARDS · $X" uppercase, USD via `formatCurrency` (never JPY). Pluralise "1 CARD". Respect the hide-balance mask (`HIDDEN_VALUE_MASK`), as the picker does. | new sheet |
| P3 | Sheet chrome: 38 top radius + glass fill + 60×4 #ccc grabber is the **iOS 26 Liquid Glass sheet**. Our tokens: `radii.sheet = 20`, grabber 36×4 gray200 (picker) / 48×4 (SheetHeader). iOS 26 glass bars are a parked item, so build on the existing solid-white sheet (radius 20) and treat the 38/glass look as the iOS 26 follow-up. **Do not** hardcode 38. If adopted, it becomes a `radii.sheetGlass` token. | `tokens.ts` L238 |

Ignore: the green dot at the right edge (~y 455) in 7108:40233 is a Figma cursor/comment artifact. The two plus-circle assets (rows 1–2 vs 3–4) differ only as exports; use one `PlusCircle`.

---

## Frame 7108:39826 — "ADD TO" sheet (Main collection checked, Watch ON)

**Maps to:** same new sheet. This is the selected state.

| # | What | Design |
|---|---|---|
| P1 | Checked row trailing icon = **solid black check-circle 20** (iconoir `CheckCircleSolid`, gray/900). `SelectionCheckCircle` (DS) defaults to 24 and a different fill, so either give it a size 20 / gray900 variant or use the iconoir glyph directly. | `packages/design-system/src/components/selection-check-circle.tsx` |
| P1 | Switch ON = gray/900 track, knob right. | new switch |
| P2 | **Behaviour of tapping ✓** is undefined: remove from that collection? no-op? A "remove" would delete the holding(s) in that collection, which is destructive, so it should route through `ConfirmDeleteSheet` if allowed at all. See Open questions. | — |

---

## Frame 7096:32574 — "NEW" sheet, empty (keyboard up)

**Maps to:** the `create` step of `apps/spotlight-rn/src/features/portfolio/components/collection-picker-sheet.tsx` (L625–655), which already uses `TextField variant="underline"`, placeholder **"Enter Portfolio Name"** (same copy as design), `NAME_MAX_LENGTH 60`, keyboard-aware padding.

**What it shows:** sheet 498 tall sitting on the system keyboard. Header: **CANCEL** (left) · **NEW** / "GENGAR · 193/162" (centre) · **CREATE** (right), same type as ADD TO. Underline field at 84 from top, 48 tall, 361 wide, placeholder Regular 15, rule gray/500. Native iOS keyboard (not something we draw).

| # | What | Where | Design | Current (picker create step) |
|---|---|---|---|---|
| P1 | Reuse: extract the create step's form (field + validation + error + `createCollection`) into a shared piece, or let the new sheet host a `step: 'list' \| 'create'` like the picker does. Don't fork the validation. | `collection-picker-sheet.tsx` | — | — |
| P2 | Header copy: **CANCEL / NEW / CREATE** + card subtitle. Picker: back chevron / "New Collection" / CREATE (purple). | new sheet | CANCEL + NEW + subtitle, gray/700 actions | chevron, "New Collection", purple action |
| P2 | Input text size 15 vs `TextField` using `typography.body` (14). This is the same token question as P2 on the page. | `packages/design-system/src/components/text-field.tsx` L58 | Regular 15 | 14 |
| P3 | Underline rule colour **gray/500** vs TextField's **gray/400** ("Figma draws the rule at gray/400"). Ask which is current. If gray/500, fix it in the primitive, not the call site. | `text-field.tsx` L79 | gray/500 | gray/400 |
| P3 | Placeholder colour: picker passes gray/400 explicitly. The design's placeholder style wasn't extractable from this frame (empty state only in screenshot). Keep gray/400. | — | — | gray/400 |

## Frame 7096:34040 — "NEW" sheet, name typed

Same as above, with value "Gengar Gengar" and a **floating "NAME" label** above the value.

| # | What | Where | Design | Current |
|---|---|---|---|---|
| P2 | Label appears **only once the field has text** (empty state shows placeholder, no label). `TextField`'s `label` is static and always shown. Either add a `floatingLabel`/`labelWhenFilled` option to the primitive, or pass `label` conditionally (`label={draftName ? 'Name' : undefined}`). The conditional is cheaper but shifts layout, since the label sits inside the 48pt box in Figma (value at y 33.5, label baseline at y 14). Cleanest: a primitive option that reserves the label slot. | `text-field.tsx` | label inside 48 box, appears on input | label above box, always |
| P2 | Label type: **Medium 11, line-height 1.3, gray/500** (this file's "Overline"). TextField uses `typography.overline` = **Regular 12** gray600. Two different Figma "Overline" definitions exist (page: 12/400; input component 216:147: 11/500). Ask the designer which is canonical, and fix the token or add `overlineFieldLabel`. | `tokens.ts` L526 | 11/500 gray500 | 12/400 textSecondary |
| P3 | CREATE enabled state: design shows the same gray/700 in both empty and filled frames. Keep the picker's disabled-opacity (0.4) when empty; it's a sensible addition. | — | — | — |

## Frame 7096:34487 — "ADD TO" after CREATE

| # | What | Design |
|---|---|---|
| P1 | After CREATE: return to the ADD TO list, the **new collection is inserted at the TOP**, already **checked**, showing "1 CARDS · $90". So CREATE = `createCollection(name)` **then** add the card into it (`createInventoryEntry({ collectionID: new.id })`). The picker's CREATE today closes and switches the active collection, which is a different behaviour. |
| P2 | Ordering: new collection first, then the rest. `Collection.sortOrder` exists. Confirm whether "newest first" is a sheet-local sort or the server order. |
| P2 | Sheet grows (header now at y 296 vs 364) to fit 5 rows, so the list should size to content with a max height and scroll. The picker caps at 50% of screen height; reuse that. |
| P3 | Thumbnail for a brand-new collection = this card's art, which is consistent with "cover = top card". |
| — | Previously-checked "Main collection" stays checked: multiple ✓ rows are valid (the same card can live in several collections as separate holdings). |

---

## Summary

### Effort per frame

| Frame | Effort | Why |
|---|---|---|
| 6977:10549 (page) | **S** | Swap hero button glyph + handler. The 15pt type change is a token decision (S once decided, M if `body`/`bodyMedium` change app-wide and tests/screens need re-checking). Chart pill only if the designer confirms. |
| 7108:40233 (ADD TO, empty) | **L** | New sheet, collection-contains derivation, per-collection add, watch switch wiring, backend cover image field. |
| 7108:39826 (ADD TO, checked) | **S** (on top of the above) | Checked icon + switch ON state; remove-on-✓ behaviour TBD. |
| 7096:32574 (NEW, empty) | **S–M** | Reuse/extract the picker's create form; header copy. |
| 7096:34040 (NEW, filled) | **S** | Floating label option on `TextField` (+ token question). |
| 7096:34487 (after CREATE) | **S–M** | create-then-add chaining, insert-at-top, optimistic counts. |

Overall: **M–L**. Most of the cost is the ADD TO sheet plus the backend cover-image field.

### New components / primitives
1. `AddToCollectionsSheet` (feature-level, `features/cards/components/`): list + create steps.
2. `Switch`/`Toggle` primitive in `packages/design-system` (40×20, gray/900 on, gray/500@50% off), or a documented decision to use native `Switch` with track colours.
3. `TextField` option for an in-box floating label shown when filled.
4. (Optional) shared `CollectionRow` (thumb + name + "N CARDS · $X" + trailing slot), so this sheet and `CollectionPickerSheet` stop drawing rows separately.
5. Backend: `coverImageUrl` (or similar) on collections.

### Token changes (fix tokens, not call sites, once confirmed)
- `typography.body` 14/400 → **15/400** and `typography.bodyMedium` 14/500 → **15/500**, if the library change is real. App-wide impact, so it needs the designer's confirmation first.
- Field label: Figma "Overline" 11/500 (input component) vs `typography.overline` 12/400. Pick one canonical role.
- `TextField` underline rule gray/400 vs design gray/500.
- Sheet: `radii.sheet` 20 vs 38 (iOS 26 glass). Defer with the iOS 26 glass work; if adopted, add `radii.sheetGlass`, don't overwrite 20.
- Hero add button glyph colour: confirm `purple500` vs `brandStrong` token.

### Open questions (for owner/designer)
1. **Watch prompt:** when the WATCH switch turns on inside the sheet, should the existing "set a target price" `TargetPriceSheet (afterWatch)` still follow? Stacking sheets over a sheet is awkward (nested RN modals can't present on iOS).
2. **What ⊕ adds:** the PDP's current language/variant/grader/condition at qty 1, with no configurator step? (Today SAVE opens the `AddToCollectionSheet` configurator with condition + quantity + CONFIRM.) Does the footer **SAVE** on an unowned card now open ADD TO instead, or keep the configurator?
3. **Tapping ✓:** remove from that collection (destructive, needs confirm), or no-op?
4. **DONE vs immediate:** does each ⊕ commit immediately (as the frames imply), or are taps staged until DONE?
5. **Printing scope of WATCH:** the watchlist is per-printing (`watchPrintingLabel`). Does the switch watch the currently selected printing? Today's hero heart does.
6. **Type scale:** is Body/Body-medium now 15 in the library (this file says so), or are these frames using stale local styles? Same question for the two "Overline" definitions.
7. **Chart chip:** outlined single "PSA 10" 10pt pill (this frame) vs the app-wide filled gray/100 13pt chips (5938:13960)?
8. **Similar tile width:** 86 (design) vs 96 (current `CARD_RAIL_TILE_WIDTH`)?
9. **Collection cover:** top-value card? Most recent add? First card? Sealed product images allowed?

### Owner rules check
- "Watchlist" copy in the design ("WATCHLIST", "WATCH THIS CARD"): compliant.
- USD: design shows only $. Pre-existing risk worth a look (out of scope): `card-price-trend-list.tsx` L143 passes `row.currencyCode` into `formatCurrency`, which would render ¥ if a row ever arrived as JPY.

### Suggested `design-map.json` update (when implemented)
Add states to `CardDetail`: `add-to-sheet` (7108:40233), `add-to-sheet-checked` (7108:39826), `new-collection-empty` (7096:32574), `new-collection-filled` (7096:34040), `add-to-after-create` (7096:34487). Add 6977:10549 as the newest owned-graded page reference, alongside 6322:8756.
