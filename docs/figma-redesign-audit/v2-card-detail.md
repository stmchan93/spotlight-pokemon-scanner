# Card page + ADD TO sheet (v2 re-audit) vs the RN app

Read-only audit, 2026-12-06, against `main` HEAD (ADD TO redesign built and on staging). Figma file `XRUD89H31ESUrvf9fGMtjW`. Previous audit: [card-detail.md](card-detail.md) (2026-12-05).

Code:
- Page: `apps/spotlight-rn/src/features/cards/screens/card-detail-screen.tsx`, `components/card-detail-hero.tsx`, `components/card-similar-section.tsx`, `components/card-price-trend-list.tsx`
- Sheet: `apps/spotlight-rn/src/features/cards/components/add-to-collections-sheet.tsx`
- Naming step: `apps/spotlight-rn/src/features/portfolio/components/collection-name-form.tsx` (shared with `collection-picker-sheet.tsx`)
- Primitives: `packages/design-system/src/components/switch.tsx`, `text-field.tsx`, `tokens.ts`

## Frames

| Node | What it is | vs previous audit |
|---|---|---|
| **7132:4909** | Full card page, 393×1800 (owned, graded on PSA) | **Replaces 6977:10549** (now deleted). Same body. The only change is the hero button: a **black `plus` 20** instead of the purple `grid-plus`. |
| **7132:4579** | The same page cropped to 852 tall, with the **purple `grid-plus`** hero button | **New.** Identical to 7132:4909 apart from the glyph (verified by diffing the two node trees). It is the earlier glyph kept beside the new one, not a different state: both show "Qty: 1". |
| 7108:40233 | ADD TO sheet: nothing checked, WATCH off | Same node, **revised**: the sheet is now **solid white** (was translucent glass), the switch is **48×24** (was 40×20), and the page behind shows the black `+`. |
| **7174:10568** | ADD TO sheet: "Main collection" ✓, WATCH **on** | **Replaces 7108:39826** (now deleted). Same content and geometry as 7108:40233. |
| 7096:32574 | NEW sheet, empty, keyboard up | Unchanged apart from the `+` behind. Still drawn on the **glass** sheet (rgba white 70%). |
| 7096:34040 | NEW sheet, "Gengar Gengar" typed, floating NAME label | Same as above. |
| 7096:34487 | ADD TO after CREATE: new collection on top, ✓ | Sheet now 570 tall. COLLECTIONS label at 88 and rows at 120 (4pt lower than the other two ADD TO frames, a Figma inconsistency: ignore). |

`design-map.json` (`CardDetailRedesign`, lines 766–809) still names **6977:10549** (twice) and **7108:39826**, both deleted. Its notes also still say "NOT built". Update the entry: page → 7132:4909, `add-to-alt` → 7174:10568, add 7132:4579 as the alternate-glyph page, and mark it built.

## Owner decisions applied (not flagged)

Body 14pt (Figma 15) · overline Regular 12 · chart grade chips filled · similar tiles 96 wide · footer UPDATE on owned cards (Figma SAVE) · ⊕ adds instantly with undo toast · ✓ tap is a no-op · WATCH switch doesn't open the target sheet · cover = most valuable card · disabled buttons gray200/gray500 · ADD TO on the radius-20 solid sheet (iOS 26 glass parked, so Figma's 38 radius and 60×4 #ccc grabber are not flagged) · Watchlist naming · USD only.

Severity: **visible** (a user would notice) / **minor** (a careful look) / **nit**. Where: **token** / **primitive** / **call site**.

---

## 1. Card page (7132:4909, alt 7132:4579)

### Differences

| # | Element | Figma | Current (file:line) | Sev | Where |
|---|---|---|---|---|---|
| P1 | **Hero add button glyph** | 7132:4909 and all the sheet frames: iconoir **`plus` 20, gray/900** (#1A1A1A). 7132:4579: `grid-plus` 20, purple/500 (#A54BFA) | `GridPlus` 20, `purple500` (`card-detail-hero.tsx:162`) | visible | call site. **Owner pick**: the newer frames all use the black `+`, so that looks current. If so, use iconoir `Plus` with `colors.gray900`. The code matches 7132:4579 today. |
| P2 | Hero add button shadow | `drop-shadow 0 0 4 rgba(0,0,0,0.06)` on the white 36 circle | No shadow (`card-detail-hero.tsx:169-182`) | nit | call site (barely visible on gray/50; it helps the circle's edge) |
| P3 | Similar-cards rail gap | Tiles 16 apart (`gap-16`, frame 7132:5146) | `gap: spacing.xs` = **12** (`card-similar-section.tsx:176`) | minor | call site → `spacing.sm`. (Tile width 96 is the owner decision; the gap is separate. The previous audit wrongly recorded the gap as 16.) |
| P4 | Top bar vertical offset | Toolbar row starts at the safe-area top (y 59), 44 controls, 16 below, hero at 119 | `paddingTop: insets.top + 8` (`card-detail-screen.tsx:3503`), so the controls and everything below sit 8pt lower | nit | call site. **Verify on the simulator first**: this was accepted in the 6322:8756 sync, and Figma's 59 may already include the gap. |

### Confirmed matching (7132:4909)

- **Hero:** gray/50 band 302 tall, 24 above and below a 182×254 card (`card-detail-hero.tsx:37,211`). Button is a 36 white circle at right 16 / top 16, radius full (`:170-182`).
- **Identity section:** white, padding 16, 107 tall. Name Title-large Bold 23 (`titleLarge`). Meta lines Medium gray/600, gap 4 (`identityBlock`). "Qty: 1 ▾" pill at the bottom-right (`InventoryQtyPill`).
- **Section rhythm:** gray/50 page. Chart card inset 8 left/right/top/bottom (`content.gap 4` + `chartCard.marginVertical 4`), radius 12, 300 tall. Then 4pt gaps between the white sections (options at 844, details at 1600, similar at 1842).
- **Chart card:** $ Bold 19, delta SemiBold 14 green/400 + TCGplayer logo, padding 20. Range row 1W/1M/3M/1Y Medium 14, selected gray/100 radius 8. (The outlined "PSA 10" pill vs filled chips is an owner decision.)
- **Options:** LANGUAGE / VARIANT / GRADER Medium 14 gray/900 caps. Chips Regular 13, px16 py7, radius 6, gray/900 vs gray/50, gap 10. Groups 24 apart, then 32 to PRICE TREND (`optionsSection.gap = spacing.xxl`).
- **Price trend:** Medium 16 header + eBay logo 50×20, 8 to the list. Rows 46 tall (py 12), full-bleed 1pt gray/200 rules, label gray/700 136 wide, 62×22 sparkline + price in a 168 group. Bottom flush (`optionsSectionFlushBottom`).
- **Product details:** Medium 16 title, 16 to the rows. Key Bold 15 gray/800, value gray/600 (14 per owner), rows 6 apart.
- **Similar cards:** Medium 16 title, 16 to the rail. 86×120 art radius 4, name SemiBold 13, meta Regular 12 gray/600, price SemiBold 12.
- **Header:** frost back bubble 44, trash + share frost capsule, title SemiBold 19 centred.
- **Footer:** white, top radius 20, shadow 0 −1 4 @8%, pt 10, gap 10, two 32-tall radius-8 buttons (purple/500 filled, gray/200 outline), Medium 14 labels, safe-area bottom (`card-detail-screen.tsx:3645-3651, 3707-3721`). The UPDATE label on owned cards is the owner decision.
- Hidden layers ("Card Info" grade strip, `hidden="true"`) are correctly not built.

---

## 2. ADD TO sheet (7108:40233 off, 7174:10568 on, 7096:34487 after CREATE)

Figma geometry (relative to the sheet top): grabber pt 6. Header row at 22, 38 tall. COLLECTIONS at 84. Rows from 116, 48 tall, 16 apart. A 1px #E8E8E8 rule 16 below the last row. WATCHLIST 16 below the rule. Watch row 32 below that (420). 34 bottom inset. Total 502.

### Differences

| # | Element | Figma | Current (file:line) | Sev | Where |
|---|---|---|---|---|---|
| S1 | **Backdrop dim** | `overlays/default` **rgba(0,0,0,0.2)** | `colors.sheetScrim` **rgba(0,0,0,0.4)** (`add-to-collections-sheet.tsx:487`, `tokens.ts:191`) | visible | **token**: twice as dark as drawn. `sheetScrim` is used by 4 sheets, so changing it to 0.2 is an app-wide call (owner). Don't override at the call site. |
| S2 | **Switch size** | **48×24** track, radius full, **21** knob, 1.5 inset (7108:40233 / 7174:10568 revised; was 40×20) | 40×20 track, 16 knob, 2 inset (`switch.tsx:15-19`) | visible | **primitive**: set `TRACK_WIDTH 48`, `TRACK_HEIGHT 24`, `KNOB_INSET 1.5` and update the "Figma 7108:40230 — 40×20" comment. Colours already match: on = gray/900, off = gray/500 @50%, white knob. |
| S3 | Long subtitle overlap | Title + subtitle in a **132-wide** centred column | `headerTitleSlot` is `absoluteFill` across the full 393 width (`add-to-collections-sheet.tsx:506-511`). A long name ("CHARIZARD EX · 223/197…") runs under ADD NEW / DONE | minor | call site: inset the slot horizontally, e.g. `left/right ≈ 88`, so `numberOfLines={1}` truncates before the actions |
| S4 | Header row top | 22 (grabber 6 + 4 + **12**) | `marginTop: spacing.sm` (16): header at 26 (`:502`) | nit | call site → `spacing.xs` (12). COLLECTIONS still lands at 84 only because `sectionLabel.paddingTop` is 20; change both together. |
| S5 | Label → first row | 16 (label 84 → rows 116) | lineHeight 17 + `paddingBottom: spacing.xs` 12: rows at 113 (`:558-564`) | nit | call site (−3pt; same gap under WATCHLIST) |
| S6 | Rule → WATCHLIST | 16 | `sectionLabel.paddingTop` 20 (`:563`) | nit | call site: give the second label its own top padding of 16 |
| S7 | Rule weight | 1px #E8E8E8 | `StyleSheet.hairlineWidth` gray200, about 0.33pt (`:552-557`) | nit | token exists: `borderWidths.containerRule` (1) |
| S8 | Grabber | 60×4 #ccc (glass chrome) | 36×4 gray200 (`:39-41, 489-496`) | — | owner decision (solid radius-20 sheet). Listed only for completeness. |

### Confirmed matching

- **Header copy and type:** ADD NEW / DONE SemiBold 13 gray/700 (`labelStrong`). ADD TO SemiBold 15 gray/900 (`bodyStrong`). "GENGAR · 193/162" Regular 12 gray/600 (`overline`), 4 gap. Gutters 16. Row min-height 38.
- **Sheet:** solid white `gray0`, top radius 20 (owner), bottom inset `max(insets.bottom, 16)` = 34 on device. Total height comes out at about 500 vs 502.
- **Section labels:** COLLECTIONS / WATCHLIST Medium 13 gray/600 (`captionMedium`) at x 16. COLLECTIONS lands at 84.
- **Collection row:** 35×48 cover at radius 2 (gray/100 fallback), 8 to the copy (`spacing.xxs`). Name Medium 14 gray/900 (`bodyMedium`), 6 gap, meta Regular 13 gray/600 (`caption`). Rows 16 apart (`spacing.sm`), no per-row dividers, `space-between` to the trailing icon.
- **Trailing icons:** iconoir `PlusCircle` 20 stroke gray/900, `CheckCircleSolid` 20 gray/900 (the Figma check is the same solid disc with a knocked-out tick). The pending spinner is 20 (`ActivityIndicator` small).
- **Watch row:** card thumb 35×48 (Figma 34.4×48, r 2.4: invisible), "WATCH THIS CARD" Medium 14, "PRICE ALERTS WHEN IT MOVES" Regular 12 gray/600, switch on the right. Switch on/off colours match (S2 is size only).
- **Behaviour:** after CREATE, the new collection is inserted on top and checked (`card-detail-screen.tsx:2422`). Multiple ✓ rows allowed. "1 CARD" singular (Figma mock "1 CARDS" is a typo). USD via `formatCurrency`, `HIDDEN_VALUE_MASK` for hidden collections. The list scrolls past 55% of the screen, so 7096:34487's 5 rows (about 466pt) just fit.
- Figma's knob is a child of the 50%-opacity off-track (so it is 50% white). Code draws the knob at full opacity. On a white sheet this is identical: no change.

---

## 3. NEW sheet (7096:32574 empty, 7096:34040 typed)

Figma: same header (CANCEL · NEW / subtitle · CREATE). Underline field at **84** (24 below the header), **48** tall, 361 wide, rule **1px gray/500**. Placeholder "Enter Portfolio Name" Regular 15 **gray/500**. Value Regular 15 gray/900. Both are **centred at y 33.5** in the 48 box, so the text sits low, just above the rule, in both states. NAME label Medium 11 / lh 1.3 gray/500, bottom at y 14. Keyboard 24 below the rule.

### Differences

| # | Element | Figma | Current (file:line) | Sev | Where |
|---|---|---|---|---|---|
| N1 | **Field top gap** | Field at 84: 24 below the header row | Form has no top padding, so the field starts right under the header at 64 (`collection-name-form.tsx:64-69`) | minor | call site: `paddingTop: spacing.lg` on the ADD TO sheet's create step. Check the Collection picker (same form) before putting it in the shared form. |
| N2 | **Empty → typed text jump** | Placeholder and value share one baseline (centre y 33.5) | Empty: placeholder vertically centred (about y 24). Typed: `inputBelowFloatingLabel` adds `paddingTop: 14`, so the text drops about 7pt on the first keystroke (`text-field.tsx:139, 160-162`) | minor | **primitive**: when `floatingLabel` is set, reserve the label slot (apply the top padding) in the empty state too, so the placeholder sits where the value will. |
| N3 | Placeholder colour | gray/500 #A0A0A0 | `placeholderTextColor={colors.gray400}` #BEBEBE (`collection-name-form.tsx:40-42`, comment cites older 3368:2573) | minor | call site (also affects the picker's create step, which should follow the same frame) |
| N4 | Underline rule colour | **gray/500** | `borderColor: theme.colors.gray400` (`text-field.tsx:83-85`) | minor | **primitive** (flagged in the previous audit as well, still open). Both the rule and the floating label (already gray500) would then match. |
| N5 | Field → keyboard gap | 24 | Form `paddingBottom: 24` + sheet `keyboardHeight + spacing.xs`: **36** (`collection-name-form.tsx:68`, `add-to-collections-sheet.tsx:325`) | nit | call site (drop the +12 when the keyboard is up). The picker does the same (`collection-picker-sheet.tsx:435`). |
| N6 | Floating label position | Box 0–14 (bottom at 14) | `top: 2` with a 16-line overline: 2–18 (`text-field.tsx:152-155`) | nit | primitive (type is the owner's Regular 12; only the offset differs, by about 3pt) |
| N7 | Sheet material | NEW frames still draw the **glass** sheet (rgba white 70%, 38 radius), unlike the now-solid ADD TO | Solid white radius 20 | — | owner decision. Note that Figma itself now mixes solid (ADD TO) and glass (NEW) for the same sheet. |

### Confirmed matching

- Header copy CANCEL / NEW / CREATE, same type and colours as ADD TO. Subtitle carries over.
- Placeholder copy "Enter Portfolio Name". The NAME label appears only once there is text and is uppercased.
- Field is 48 min-height, 361 wide (16 gutters), with an underline only.
- Max length 60, `returnKeyType="done"` submits. CREATE is disabled (opacity 0.4) when blank: an addition, since Figma draws CREATE gray/700 in both frames.
- Inline error in red caption. CREATE failure keeps the typed name.

---

## Summary

| Area | Visible | Minor | Nit |
|---|---|---|---|
| Page (7132:4909) | P1 hero glyph (owner pick: `+` black vs grid-plus purple) | P3 similar gap 12→16 | P2 button shadow, P4 +8 top bar (verify) |
| ADD TO | S1 scrim 0.4 vs 0.2 (token, owner), S2 switch 40×20 → 48×24 (primitive) | S3 long subtitle overlaps actions | S4–S7 spacing ±3–4pt, hairline rule |
| NEW | — | N1 field 20pt high, N2 placeholder/value jump, N3 placeholder gray400→500, N4 rule gray400→500 | N5 +12 above keyboard, N6 label offset |

**Fix first (no decision needed):** S2 switch size, P3 rail gap, S3 title-slot inset, N1 field top padding, N2 floating-label slot, N3 + N4 gray/500, and the `design-map.json` node IDs.

**Owner calls:** P1 (black `+` per 7132:4909, or keep purple grid-plus per 7132:4579). S1 (lighten the app-wide `sheetScrim` to Figma's 0.2, or keep 0.4).
