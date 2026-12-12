# Scanner (Figma 7174:11533) vs the RN scanner

Read-only audit, 2026-12-06. Frame: [Scanner 7174:11533](https://www.figma.com/design/XRUD89H31ESUrvf9fGMtjW/Spotlight-App?node-id=7174-11533) (393×852, iPhone 15/16).
Code: `apps/spotlight-rn/src/features/scanner/screens/scanner-screen.tsx` (render 4773–5317, styles 5531+), `raw-scanner-capture-surface.tsx` (frame geometry, scrim, prompt), `components/scan-target-pill.tsx`, `components/tab-pager/app-tab-bar.tsx`.
`design-map.json` "Scanner" still points at `1041:3488` (an old frame). Add 7174:11533 as the empty-tray state once this lands.

## What the frame shows

The empty scanner (SCAN: 0), tray collapsed, on a camera photo:

1. **Top:** no chrome row. There is no Chat pill and no glass pill. A centred, bare white label `POKEMON EN 🇺🇸 ⌄` sits just above the frame.
2. **Frame:** a 329×428 rounded box with a purple 1px outline, 32pt from each screen edge, centred slightly above the middle of the screen. The camera shows clear inside it; everything outside is dimmed with black at 50%.
3. **Inside the frame, bottom-right:** 2x / 1.5x (white glass circle) / 1x, then `SINGLE ⌄`. These are the same as today.
4. **Bottom:** the handle, then one info row: `SCAN: 0 ✕` · `ADD ALL` on the left, `TOTAL: $0` on the right. No tray panel or backdrop is drawn (it is empty).
5. **Tab bar (black, Scan look):** **HOME · SCAN · SEARCH · SOCIAL**. That is 4 tabs: SOCIAL shows the avatar, and SCAN is selected with the gray-800 pill.

There is **no "Tap to scan" prompt** and **no top or bottom camera fades**.

## Differences

Severity: **visible** (a user would notice) / **minor** (a careful look) / **nit**. "Token" = fix in `packages/design-system/src/tokens.ts`; "call site" = fix in the scanner file.

### A. Top chrome (scan-target selector)

| # | Element | Figma | Current (file:line) | Sev | Where | Effort |
|---|---|---|---|---|---|---|
| A1 | Chat pill | **Not drawn** | `AssistantChatPill` at the frame's left edge, `scanner-screen.tsx:4962` | visible | call site | S (remove) — **owner decision** (Ask Ekalight's only entry on the scanner; under new_tab_layout CHAT is a tab, but this frame's bar has no CHAT) |
| A2 | Selector shell | **Bare text, no pill**: row, gap 6, no padding/height | Light frost `GlassSurface` pill, height 44, px 16, radius 999, `scan-target-pill.tsx:80-91` | visible | primitive (`ScanTargetPill`) | S–M: add a `variant="bare"` rather than fork |
| A3 | Selector position | Centred horizontally, top **147** (≈12pt above the frame top at 177) | Right-aligned at the frame's right edge, top = `safeAreaTop` (59), row `topChromeRow` `scanner-screen.tsx:4950-4971`, `5555-5562` | visible | call site | S |
| A4 | Label colour | White (`gray/0`) | `gray900` on the white glass, `scan-target-pill.tsx:73` | visible | call site/primitive | S |
| A5 | Label type | Medium 14, line "normal" (Label) | `textStyles.label` Medium 14 / 18 — same | ✓ | — | — |
| A6 | Label copy | `POKEMON` + `EN` as two texts (gap 6), no accent | One string `label.toUpperCase()` → "POKÉMON EN" (`use-scanner-target-config.ts:110-119`) | nit | — | keep: the é is the brand spelling and the gap is the same 6 |
| A7 | Flag | 18×18 round, after the label | `RoundFlag size={18}` — same | ✓ | — | — |
| A8 | Chevron | 14×8 SF chevron.down, **white** | 14×8 path, stroke **gray900** (`scan-target-pill.tsx:56-66`) | visible | primitive | S (colour prop) |
| A9 | Legibility | Plain white text over a 50% dim | — | risk | — | A white label has no chip under it. Over a bright scene it relies on the 50% scrim (B3); consider the same 0/1/3 @45% text shadow the zoom labels use (`scanner-screen.tsx:5706-5711`) |

### B. Frame (reticle), scrim, prompt — **touches the capture crop, read the risk note**

On iPhone 15/16 (insets 59/34) the current frame works out to x 43, y 131, **307×429**. This is the card-shaped crop drawn as the frame (`raw-scanner-capture-surface.tsx:317-376`, `controlsInsideFrame` at `scanner-screen.tsx:1486`).

| # | Element | Figma | Current (file:line) | Sev | Where | Effort |
|---|---|---|---|---|---|---|
| B1 | Frame width | **329** (left/right 32) | **307** (x 43). Crop = largest 630:880 rect inside a 361-wide box, `raw-scanner-capture-surface.tsx:340-347` | visible | geometry | M |
| B2 | Frame aspect | **361:470** (h/w 1.302) — wider than a card | 630:880 (h/w 1.397) — the frame **is** the card crop (`:375-376`) | visible | geometry | M |
| B3 | Frame vertical position | Top **177**, bottom **605**, centred at `50% − 35` | Top **131** (`safeAreaTop + 72`, `:316`), bottom 560 (26 above the handle) | visible | geometry | M–L |
| B4 | Frame height | ≈428 | 429 | ✓ | — | — |
| B5 | Outline | 1px `purple/500` | 1px `purple500` (`reticleRestingOutlineColor`, `:82`, `:88`) | ✓ | — | — |
| B6 | Corner radius | **16** (`radius-16` = `radii.lg`) | **12**: `scannerReticleCornerRadius` (`:89`), also used for the scrim cut-out (`:762`) | minor | constant → use `radii.lg` | S |
| B7 | Outside dim | `rgba(0,0,0,0.5)` flat | `colors.scannerScrim` **0.40** (`tokens.ts:153`) **+ iOS blur intensity 10** outside the frame (`scanner-screen.tsx:255`, `:4787`; `raw-scanner-capture-surface.tsx:730-750`) | minor | token (`scannerScrim`) / call site (blur) | S. The blur is a 2026-11-16 design-review choice, so keep it unless the owner says otherwise |
| B8 | Top fade | Not drawn | Black 15%→0 over 118pt, `scanner-screen.tsx:4908-4925` | nit | call site | S (remove, or keep: it is invisible under a 50% scrim) |
| B9 | Bottom fade | Not drawn | White 0→20% over the collapsed-tray height, `scanner-screen.tsx:4928-4949` | minor | call site | S. It lightens the band behind the info row; Figma's band is just the 50% dim |
| B10 | "Tap to scan" prompt | **Not drawn** | `scanPrompt` Medium 14 white at `promptTop`, `raw-scanner-capture-surface.tsx:798-801`, `983-995`; copy at `scanner-screen.tsx:4600-4604` | visible | call site | S. **Owner decision**: it is the only first-scan instruction (first-scan matters for activation, see post-Hawaii notes). The "Capturing scan…" and binder-hint variants share the slot |

**Risk for B1–B3 (core-feature risk).** In `figmaFrame` mode the drawn frame **equals** `captureCropRect`. That is the region sent to matching (`makeReticleSourceImageCrop`, `scanner-screen.tsx:3145-3215`). The owner also fixed "Single and 3×3 frames IDENTICAL size" (11/16).

- **Safe route (visual only):** keep the crop exactly as it is (307×429, card aspect) and draw a separate, wider **visual** rect (329 wide, same height and centre). The crop sits centred inside it. This is how the pre-11/16 code worked (`reticle: { height, width, x, y }` vs `captureCropRect`), so it is a small change in `makeRawScannerCaptureLayout`.
  - The tap target (`reticleCaptureButton`), the scrim cut-out, the outside blur strips and the zoom-column anchor (`controlsFrameRect`, `scanner-screen.tsx:1496`) should follow the **visual** rect.
  - The binder 3×3 shares the card aspect, so both modes still draw the same box.
  - Caveat: a user filling the wider frame with a card leaves ~11pt of background on each side of the crop. That is the "~16% background beside a fitted card" the 11/16 change removed (`:333-335`).
- **Moving the frame down 46pt (B3)** moves the crop too. The crop size is unchanged, so matching pixels per card are unchanged, but the hand position changes. It also only fits because Figma shows the **empty** tray. With a collapsed row (102pt) the tray top sits ~17pt above the current frame bottom, so a frame bottom at 605 would run under the tray row. **Get a Figma frame with ≥1 scan row before moving it.** Do not change `SCANNER_TOP_CHROME_HEIGHT` (`:58`, frozen on purpose).
- Do not touch the camera props (`lockMacroLens`, zoom application, `SETTLE_MS`, focus). None of this needs them.

### C. Zoom controls + scan-mode dropdown (inside the frame)

| # | Element | Figma | Current (file:line) | Sev | Where | Effort |
|---|---|---|---|---|---|---|
| C1 | Order / stack | 2x, 1.5x, 1x, SINGLE ⌄, column gap 16, right-aligned | Same order, `zoomDock` gap 16 + `controlsColumn` gap 16 (`scanner-screen.tsx:5569-5575`, `5655-5658`) | ✓ | — | — |
| C2 | Inset from frame | right **15.5**, bottom **15.5** (inside a 1px border, so ≈16 from the outer edge) | right `spacing.sm` 16; bottom `spacing.xs` 12 + trigger `paddingVertical` 4 = 16 visual (`:5006-5007`, `:5641-5646`) | ✓ | — | — |
| C3 | Selected zoom chip | 32 circle, white glass (65% white + burn/darken), shadow 0/8/40 @15%, label Medium **12** gray-900 | `GlassSurface` frostTint, 32 high, min-width 32, `shadows.glassPill`, label `overlineMedium` 12 gray900 (`:5668-5704`) | ✓ | — | — |
| C4 | Unselected zoom | Bare, Medium **13** white, in a 32×32 box | `captionMedium` 13 white + text shadow 0/1/3 @45% (`:5688-5711`) | nit | — | keep the shadow (deliberate, for legibility) |
| C5 | Zoom glyph | `2x` with a lowercase **x** (two spans) | `2×` (U+00D7) `:5046`, `:5052` | nit | call site | S. The Figma render looks like ×; confirm. The accessibility label already says "×" |
| C6 | Mode label | `SINGLE`, Regular 12 white (Overline, owner: Regular 12) | `captionRegular` 12/16 white + shadow (`:5647-5654`) | ✓ | — | — |
| C7 | Mode chevron | SF chevron.down **11×7**, gap 4 | `IconChevronDown size={12} strokeWidth={2}` (`:5079`); a 24-box icon scaled to 12, so the glyph is ≈ 7×4 | minor | call site | S: draw the same 14×8-style SF path at 11×7 (as `PillChevron` does) |

Binder modes: Figma draws only SINGLE. The menu (`binder-layout-menu.tsx`) and the 9-card-only rule are unchanged.

### D. Tray header (collapsed, empty)

| # | Element | Figma | Current (file:line) | Sev | Where | Effort |
|---|---|---|---|---|---|---|
| D1 | Handle | 36×4, radius 2, `gray/100` | Same (`:6095-6102`) | ✓ | — | — |
| D2 | Handle → info row | **10** (handle bottom 716 → row top 726) | handleWrap `paddingBottom` 4 + row `paddingVertical` 4 = **8** (`:6103-6107`, `:5927-5933`) | nit | call site | S |
| D3 | Info row → tab bar | **16** (row bottom 749 → bar top 765) | Empty state: row pb 4 + header pb 4 + `trayEmptyFill` 12 + `trayBottomInset` 24 ≈ **44** (`:5927`, `:6087-6090`, `:6077-6086`, `:1472`) | visible | call site | S–M. Shrinking the empty peek must keep `rawScannerTrayEmptyPeekHeight` and the frame layout (which reserves the **collapsed-row** height, `:1473-1482`) apart, or the frame will move. Verify on the sim |
| D4 | Row width | 361 (16 each side) | `paddingHorizontal: 16` | ✓ | — | — |
| D5 | SCAN pill | gray-900, radius 32, px 6 / py 4, gap 4, SemiBold 12 white `SCAN: 0` | Same (`trayInfoPill` `:5945-5960`, `captionStrong`) | ✓ | — | — |
| D6 | SCAN pill ✕ at 0 scans | **Shown** (`SCAN: 0 ✕`) | Hidden when `trayCount === 0` (`:5170`) | minor | call site | S. **Owner decision**: a ✕ on an empty tray does nothing. Recommend keeping it hidden |
| D7 | ADD ALL at 0 scans | **Shown**, SemiBold 12 white, 16 right of SCAN | Hidden when `trayCount === 0` (`:5191`); style matches (`:5979`, gap `:5934-5939`) | minor | call site | S. Same decision as D6. Recommend hidden (or shown disabled at reduced opacity) |
| D8 | TOTAL pill | `TOTAL: $0`, **no chevron** | Always draws a 12pt chevron (the discount menu trigger) + optional `NN%` tag (`:5205-5230`) | minor | call site | S. **Keep the chevron**: the deal-discount menu has no other entry. Hiding it only when the total is $0 is an option |
| D9 | Backdrop | None drawn (empty) | Blur 88 + 40% black, visible only while dragging/expanded (`:1667-1677`, `:5123-5138`) | ✓ | — | — |
| D10 | Tray rows | Not in this frame | `ScanTrayList` / `CaptureTrayRow` — unchanged | — | — | Rules hold: one merged warning chip per row; never drop `candidates[]` |

### E. Tab bar (Scan look)

| # | Element | Figma | Current (file:line) | Sev | Where | Effort |
|---|---|---|---|---|---|---|
| E1 | **Tabs** | **HOME · SCAN · SEARCH · SOCIAL** (4) | new_tab_layout: **HOME · SCAN · CHAT · PROFILE** (`lib/tab-pager.ts:20`, labels `app-tab-bar.tsx:63-71`); legacy prod: HOME · SEARCH · SCAN · WATCHLIST · SOCIAL | visible | — | **Owner decision.** This frame contradicts 6977:15963 (CHAT/PROFILE). If adopted: a new pager order + `TAB_CELL_WIDTHS` for search/social in the 4-tab row, plus guest-open-tab rules (`tab-pager.ts:42-56`). M |
| E2 | Bar | black, pt 8, px 16, pb 25, row 54 | `scannerTray` #000, `tabBarScanTopPadding` 8, row 54, `max(25, inset)` bottom (`tokens.ts:320-326`) | ✓ | — | — |
| E3 | Cell | px **24**, pt 6, pb 7, gap 1 | 18pt side padding + label (fixed widths), 6/7/1 (`app-tab-bar.tsx:77-98`) | nit | — | keep (owner 2026-12-01 sizing) |
| E4 | Icons | home 24, viewfinder/search/avatar **20** | 25 / 21 (`app-tab-bar.tsx:74-76`) | nit | — | keep (owner 2026-12-01: iOS defaults) |
| E5 | Labels | SemiBold **9** / 12, selected white, unselected gray-300 | `textStyles.tabLabel` SemiBold **10** / 13 (`tokens.ts:760`), colours match (`:162-167`) | nit | — | keep (owner 2026-12-01) |
| E6 | Selection pill | gray-800, radius 100, full cell height | `DARK_PILL` gray800 | ✓ | — | — |
| E7 | SOCIAL icon | Avatar (wabisabi photo masked to a 19.5 circle) | `SocialAvatar` (photo → raster → ProfileCircle) — same idea | ✓ | — | — |

## Not in this frame / unchanged

- The camera-denied card, the capture flash, the reticle lock pulse (purple → white), the binder page grid and review, the price sheet, the change-card picker, and the eBay rows. None are drawn here, so none change.
- Camera behaviour: macro lens lock, AF settle gate, zoom application, capture resolution. These are visual-only changes; nothing here requires touching them.

## Decisions needed from the owner

1. **Tab bar:** HOME · SCAN · SEARCH · SOCIAL (this frame) or HOME · SCAN · CHAT · PROFILE (6977:15963, built)?
2. **Chat pill:** remove it from the scanner as drawn? If CHAT is not a tab (Q1), the scanner loses its Ask Ekalight entry.
3. **"Tap to scan":** drop it as drawn?
4. **Frame:** a wider-than-card visual frame (329, crop unchanged), or keep frame = crop (307)? Move it down to Figma's centre? This needs a Figma frame **with scan rows** first.
5. **Empty tray:** show `✕` and ADD ALL at 0 scans as drawn, or keep them hidden? Keep the TOTAL chevron (discount menu)?
6. **Outside-frame blur:** keep it (11/16 review), or flat 50% as drawn?

## Suggested build (all visual; no scan logic)

1. **S (no decisions):**
   - Frame radius 12 → `radii.lg` 16 (B6).
   - `scannerScrim` 0.40 → 0.50 (B7; check the Collection/other uses of the token first).
   - Mode chevron 11×7 (C7).
   - Handle gap 10 (D2).
2. **S–M:**
   - `ScanTargetPill` bare variant: white text and chevron, centred above the frame (A2–A4, A8); add a text shadow for legibility.
   - Tighten the empty tray to 16 above the bar (D3).
3. **After decisions:**
   - Chat pill (A1), prompt (B10), empty-state ✕/ADD ALL (D6/D7), tab set (E1).
   - Frame width/position (B1–B3): use the visual-rect route and keep `captureCropRect` byte-identical. Re-run the scanner layout unit tests and a sim screenshot of `spotlight://dev/scanner` and `spotlight://dev/scanner-binder`.

Effort overall: **M** with the frame kept where it is; **L** if the frame moves and the tab set changes.
