# Spotlight React Native Design System

This package is the single source of truth for shared React Native design tokens and reusable UI primitives.

## Purpose

Use this package for:

- typography tokens
- color tokens
- spacing and radius tokens
- shared cards
- shared buttons
- shared icon buttons
- shared search fields
- shared text fields
- shared section headers
- shared sheet headers
- shared screen headers
- shared state cards
- other basic RN primitives that should stay visually uniform across screens

Do not use this package for:

- card-domain business logic
- scanner-only orchestration
- deeply app-specific composites that only make sense in one feature flow

Those should live in the RN app and compose the primitives from this package.

## Source Of Truth Files

- tokens: `src/tokens.ts`
- theme context: `src/theme.tsx`
- exports: `src/index.ts`
- primitives: `src/components/*.tsx`

## Current Tokens

Defined in `src/tokens.ts`:

- `fontFamilies`
- `colors`
- `spacing`
- `radii` — always paired with `borderCurve: 'continuous'` (iOS smooth corners ≈ Figma 60% smoothing; not valid on Image styles — clip via the wrapper View)
  - `radii.sheet` (20) — **rule: every bottom/sliding sheet uses `radii.sheet` on its top corners and square (0) bottom corners** (`border-radius: 20px 20px 0 0`, Figma 5753:18889), with `overflow: 'hidden'`. `SheetSurface` applies it; hand-built sheets set `borderTopLeftRadius`/`borderTopRightRadius: radii.sheet`. Centered dialogs and popover menus are not sheets.
  - `radii.xs` (4) — Figma radius-4, the set page tile's QTY stepper bar
- `cardGrid` — the card-view grid (gray-50 page, white tiles, 4pt gap/radius, 136pt `artHeight` art slot); `cardGrid.ownedBadge*` size and colour the set page's owned marker (a ✓ for one copy, "×N" for more, top-right of the art); unowned cards are full colour; `cardGrid.pressedOpacity` (0.7) is a card tile's pressed state
- `textStyles.captionTinyMedium` — raw Medium 10 (set page stepper "QTY: 1"), flagged non-library like `captionTiny`
- `layout` — includes `pageBottomPadding` (16, the gap below every scrollable page's last content at full scroll — apply it with the app's `usePageBottomPadding()`, which adds the tab-bar / safe-area inset); `rowThumbnailWidth`/`rowThumbnailHeight` (58x80, the `CardListRow` raw art slot; radius `inventoryArtRadiusRaw`) and `swipeActionWidth` (88, the action behind a swipe-left row); `tabBarRowHeight` / `tabBarMinBottomPadding` / `tabBarIconSlotHeight` (54 / 25 / 28) plus `tabBarLightTopPadding` / `tabBarScanTopPadding` (16 / 8), `tabBarSidePadding` (25), `tabBarCellOverlap` (8) and `tabBarGlassOutset` (4) — the JS tab bar (Figma 6711:2913 light, 6813:14890 Scan); `colors.tabBarSelection` (#E8E8E8 @ 80%, Figma 7127:4256) is its light selection pill and `shadows.tabBarCapsule` (0/8, blur 40 @ 12%) its glass lift
- `shadows`
- `textStyles`
- `borderWidths` — `rule` (0.5pt hairline); `ruleSnapped` is the same line snapped to whole physical pixels, for stacked list dividers (a raw 0.5pt line renders 1px or 2px depending on its y-offset, so lists zebra)
- `cardGridRule` — the one rule a CARD-VIEW GRID draws between its cells (`{ color, width }`). Collection and Wishlist render the same tile in the same grid, so they draw the same line; before this token they had drifted to gray-400 at 0.5 and gray-100 at 1 while the frames called for gray-300 at 1. New card grids consume it rather than picking a gray.
- `MAX_FONT_SIZE_MULTIPLIER`
- `colors.mediaScrim` / `colors.mediaPlayButton` — chrome over video thumbnails (`VideoTile`)

## Font Scaling Policy

iOS/Android Dynamic Type ("Larger Text") is **capped at `MAX_FONT_SIZE_MULTIPLIER` (1.2)**, not disabled — text still grows up to ~20% for accessibility but never blows up our fixed `fontSize` + baked-`lineHeight` layouts. The cap is applied globally at the app root (`apps/spotlight-rn/src/lib/text-scaling.ts` sets `Text`/`TextInput` `defaultProps.maxFontSizeMultiplier`) and is also set explicitly on the shared text primitives (`AppText`, `TextField`, `SearchField`). Precisely-measured elements that can't follow scaling (`RollingNumberText`, auth OTP cells) opt out with `allowFontScaling={false}`. To adjust the ceiling, change the single constant in `src/tokens.ts`.

Current typography roles (Figma library scale, 2026-10-18 — Plus Jakarta Sans,
0 tracking, line box = round(size × 1.3); see `docs/type-scale-migration/`):

- `display` — Bold 29, the page headline (`ScreenHeader`, Account, balance)
- `titleLarge` — Bold 23, sheet titles (`SheetHeader` `title`), onboarding titles
- `titleMedium` — SemiBold 19, `SectionHeader` default, `SheetHeader` default, `PriceText` default
- `titleSmall` — SemiBold 17, headings inside a page, `StateCard` title, nav titles
- `bodyLarge` — Regular 16, the auth section titles ("LOG IN")
- `body` — Regular 14, long-form copy, inputs, `SearchEntryPill`
- `bodyMedium` — Medium 14, the default label for every tappable control
  (`Button`, `PillButton`, `SegmentedControl`, `FloatingBottomNav`, `PageTabs`)
- `label` — Medium 14, chips, group labels, collection search; placeholder-gray
  color by default, sites override
- `caption` — Regular 13, helper text, `FollowButton`
- `captionMedium` — Medium 13, helper text with weight, scanner segments, `Toast`
- `overline` — Regular 12, meta lines, eyebrows, badges, time separators

Non-library roles (metrics the Figma frames still draw raw — flagged to the
designer; keep using them where the frame does):

- `headline` — SemiBold 16, post author, Events section title
- `bodyStrong` — SemiBold 15, mover-tile price
- `titleXsmall` — SemiBold 14, toolbar titles ("WISHLIST"), list/tile trend lines, `EditDoneButton`
- `titleXsmallBold` — Bold 14, event row title
- `labelStrong` — SemiBold 13, reaction counts, NEW POST / POST, `TrendPill` md
- `feedRowTitle` — Bold 15, list prices (`CardListRow`, `InventoryCardTile`), event card titles
- `detailTitleBold` — Bold 19, event detail title
- `sectionEyebrow` — Medium 13 at +0.39 (3%) tracking, gray-600; show section eyebrows ("UPCOMING", "PAST SHOWS", `SectionEyebrowHeader`)
- `captionStrong` — 12/600, section links on the feed blocks ("See the meta ›"), the tile day-change pill
- `micro` — SemiBold 11 tracked (scanner chrome only)
- `cardMeta` / `cardMetaStrong` — 11/400 and 11/600, a news row's "Source · 2h"
- `chipLabel` — 11/600, `DeltaPill`, `RankBadge`, `OwnedTag`, `TrendPill` sm, outlined tag chips
- `tag` — 10/700, `LaneTag` and the video duration badge
- `countBadge` — SemiBold 10, `CountBadge`
- `microStrong` — SemiBold 9, the date after `InventoryCardTile`'s price change ("SINCE MAR 26’", Figma 7257:4530)
- `navLabel` / `navLabelSelected` — 11, native tabs own the real bar
- `tabLabel` — SemiBold 9/12, no tracking; the JS tab bar (Figma 6711:2913)

Legacy aliases (`title`, `titleCompact`, `control`, `bodySmall`, `captionRegular`,
`displayLarge`, `sectionTitleBold`, `feed*`) resolve to the library role with the
same metrics and are being removed as call sites are re-roled. Do not use them in
new code.

Current scanner surface tokens:

- `scannerCanvas`
- `scannerTray`
- `scannerSurface`
- `scannerSurfaceMuted`
- `scannerSurfaceStrong`
- `scannerOutline`
- `scannerOutlineSubtle`
- `scannerTextPrimary`
- `scannerTextSecondary`
- `scannerTextMuted`
- `scannerTextMeta`
- `scannerGlow`
- `scannerValuePill`

## Current Primitives

### Button

File: `src/components/button.tsx`

Use for standard actions.

Current API concepts:

- variants:
  - `primary`
  - `secondary`
  - `ghost`
  - `outline` — white card on a `gray200` (#E8E8E8) border with a `gray900` label (PDP secondary action)
  - `accent` — `purple500` (#A54BFA) fill with a white label (PDP ADD ITEM accent)
  - `dark` — `gray900` (#1A1A1A) fill with a white label (black commit CTA, e.g. Add-to-Collection CONFIRM)
  - `destructive` — `dangerStrong` (#D93025) fill with a white label (destructive CTA, e.g. bulk Remove)
- sizes:
  - `xs` — 32px min height, 12/8 padding (compact form-footer action)
  - `sm`
  - `md`
  - `lg`
- shape (defaults to `pill`):
  - `pill` — fully rounded (radius 999), the historical default
  - `rounded` — `radii.sm` (8) corners
- label styles (`labelStyleVariant`):
  - `bodyMedium` (default) — Figma Body-medium, Medium 14; `control` and
    `bodyStrong` are legacy aliases that resolve to it
  - `body` — Regular 14
  - `label` — Figma Label, Medium 14 (chip-style actions)
  - `caption` — Figma Caption, Regular 13
  - `overline` — Medium 12 (`overlineMedium`), the 32pt show buttons VIEW SHOW / SHOW MORE (Figma 7073:25079)
- optional `leadingAccessory`
- optional `trailingAccessory`
- `uppercase` — sets the label in capitals. Figma's full-width form CTAs ("Continue", "Sign Up")
  are mixed case; its compact actions (ADD, POST, FOLLOW, CANCEL / SAVE, UNBLOCK) are uppercase.
  Off by default; opt in per call site.
- `disabled` — filled variants (`primary` / `dark` / `accent` / `destructive`) collapse to the disabled look: a flat `gray200` (#E8E8E8) fill, `gray500` (#A0A0A0) label, **no border** (as drawn in the 6986:16373 redesign; owner 2026-12-06, replacing the old gray400 / white look). Use this for every disabled CTA instead of a local style. Light/bordered variants keep a subtle premixed-alpha fade. (Borders are drawn transparent rather than as a translucent same-color ring, which used to composite into a dark outline.)
- `disabledAppearance` — `flat` (default, the gray/200 + gray/500 look above) or `faded`: a filled variant keeps its own
  fill and label at 45% opacity. Use `faded` only for a CTA that is "coming soon" rather than unmet (paywall preview).

PDP usage: `<Button variant="outline" shape="rounded" labelStyleVariant="label" … />` and
`<Button variant="accent" shape="rounded" labelStyleVariant="label" … />`.

Edit-Profile footer usage (Figma 3083:12784):
`<Button variant="outline" shape="rounded" size="xs" labelStyleVariant="label" … />` paired with
`<Button variant="dark" shape="rounded" size="xs" labelStyleVariant="label" … />`.

### IconButton

File: `src/components/icon-button.tsx`

Use for icon-only actions like back, close, or compact utility controls.

Current API concepts:

- variants:
  - `elevated`
  - `brand`
  - `ghost`
  - `outlined` (white fill, `gray300` hairline border)
  - `hairline` (no fill, `gray200` border — Search's filter square beside the field, Figma 6876:2868)
  - `filled` (borderless `gray100` — the Collection / Insights / Wishlist toolbar buttons, Figma 5722:21021)
  - `dark` (solid `gray900`; caller draws a white glyph — Search's filter button with filters on, Figma 6813:15715)
- `shape`: `circle` (default) or `rounded` (rounded square at `radii.sm`)
- `size` defaults to `iconButtonDefaultSize` (34); size a glyph in a default
  button with `iconButtonDefaultGlyphSize` (17) instead of a literal
- `selected` (optional): for toggle buttons (the assistant's 👍/👎); sets
  `accessibilityState.selected`. The caller still owns the selected visuals
  (variant / glyph color).

### SearchField

File: `src/components/search-field.tsx`

Use for reusable search inputs across inventory, catalog, and history surfaces.

Current API concepts:

- shared shell
- optional custom leading node (`leading={null}` drops the search glyph)
- RN `TextInput` props passthrough
- `multiline` on `size="collection"`: starts at the search bar's 40pt
  (`searchFieldCollectionHeight`), grows to `searchFieldMultilineMaxLines` (5)
  lines, and bottom-aligns `trailing` with the last line. This is the Ask
  Ekalight chat composer, so chat input matches every search bar.
- `variant="ai"`: Search's field (Figma 7021:18626). 44pt
  (`searchFieldAiHeight`) glass pill, 1pt Ekalight AI `GradientRing`, 20pt
  glyph, 10 insets, 8 gaps, Label 14 text. Overrides `size` / `surface`; the
  screen passes the flare (and a clear button) as `trailing`.
- `placeholderHints`: example queries that take turns with `placeholder`
  (every `ROTATING_PLACEHOLDER_INTERVAL_MS`, 3.5s) while the field is empty and
  unfocused. Reduce Motion keeps the static placeholder. Give the input a fixed
  `accessibilityLabel`. Search passes "Search or ask anything…" plus
  "Try “…”" hints (owner 2026-12-06).

### useRotatingPlaceholder / useSystemReduceMotion

File: `src/components/use-rotating-placeholder.ts`

`useRotatingPlaceholder(placeholder, hints, active)` returns the placeholder,
then each hint in turn, while `active` and Reduce Motion is off. It backs
`SearchField placeholderHints` and `SearchEntryPill hints`.
`useSystemReduceMotion()` tracks the OS setting (also used by `AnimatedPopover`).

### SlidingText

File: `src/components/sliding-text.tsx`

One line that, when `text` changes, slides the old line down and out while the
new one slides down into place (320ms ease-out; instant under Reduce Motion).
`style` lays out the clipping box, `textStyle` is the typography. Draws the
rotating hints of `SearchEntryPill hints` and `SearchField placeholderHints`
(the field keeps its native placeholder, transparent, for screen readers).

### GradientRing

File: `src/components/gradient-ring.tsx`

The 1pt `gradients.ekalightAi` pill border, absolutely filling a parent that
measures itself (`height`, `width`). Used by `SearchField variant="ai"`.

### SearchSuggestionRow

File: `src/components/search-suggestion-row.tsx`

Search's compact typing row (Figma 6986:16991): a 32pt `leading` slot
(`CardThumbnail size="xs"` or a 32pt `Avatar`), Label 14 `title`, Regular 12
gray-500 `subtitle`, 20pt chevron. No fill or padding; the list owns the 20
gap. `CardThumbnail size="xs"` is 32×45 with `radii.xs`.

### SearchEntryPill

File: `src/components/search-entry-pill.tsx`

Use for a top-bar search *entry point* — a pill that looks like a search field
but behaves as a button, opening a real search surface elsewhere. `SearchField`
stays the primitive for anything you actually type into.

Current API concepts:

- 44pt tall at `radii.pill`, sized to match the 44pt `GlassNavBubble`s
  (`size="medium"`) beside it in the profile top bar (Figma 4299:94902)
- `variant`: `solid` (default) — `gray50` fill with a 1pt `searchBorder`
  stroke; `glass` — the `GlassNavBubble` Liquid Glass shell (Figma 4134:49518),
  `glassFallback` fill + `glassPill` lift and no stroke where real glass is
  unavailable. The profile (You) top bar uses `glass`; `ai` — the new Home
  search (Figma 6977:9951): white fill, 1pt `gradients.ekalightAi` border (an
  SVG ring sized from layout), 20pt search glyph, `searchPlaceholder` (Light 15)
  label in `gray500`, 10pt insets with 8 between glyph and label
- `trailing`: optional node pinned to the trailing edge (the label flexes to
  push it there) — Home passes the 20pt `EkalightAiFlare` (Figma 7118:45358)
- `hints`: example queries that take turns with `label` every 3.5s (static
  under Reduce Motion). Pass a fixed `accessibilityLabel` with it. Home uses
  "Search or ask anything…" + "Try “…”" hints, label "Search or ask anything"
- label role: `typography.body` (Figma Body, Regular 14) in `gray600`, left-aligned
- `leading?: ReactNode` — optional badge at the leading edge (the app mark in the
  feed top bar). In flow, not absolute: badge and label are ONE group starting
  8pt in from the pill's left edge with 4pt between them, which is what the
  frame draws — the label is not centred in the full pill

### GlassNavPill

File: `src/components/glass-nav-pill.tsx`

A text action in a top bar ("NEW CHAT", "CLEAR ALL" on Ask Ekalight, Figma
6530:17111 / 6530:17044), in the same frost glass as `GlassNavBubble
material="frost"` so it sits beside those bubbles as one family.

- `label` — shown as given; pass uppercase copy in JS, never `textTransform`
- `size` — height from `glassNavBubbleSizes` (default `compact`, 40pt); width follows the label with 12pt insets
- label role: `typography.captionMedium` (Figma Caption-medium, 13/500) in `gray900`
- `disabled` dims to 45% like the bubbles

### TextField

File: `src/components/text-field.tsx`

Use for reusable single-line form inputs.

Current API concepts:

- optional label
- optional helper text
- optional leading and trailing nodes
- RN `TextInput` props passthrough
- forwarded `ref` to the underlying `TextInput` (for `focus()` / `blur()`)
- `variant`:
  - `filled` (default) — rounded, tinted box; the standard form input
  - `underline` — no fill or box, just a bottom rule. For surfaces where the
    input IS the content rather than one row of a form (the New Collection name
    field, Figma 3357:9430)
- `floatingLabel` — an in-box eyebrow (Overline, gray/500) shown above the
  value only once the field has text; empty fields show just the placeholder
  (Figma 7096:34040 "NAME")

### ScreenHeader

File: `src/components/screen-header.tsx`

Use for page-level headers and top chrome copy blocks.

Current API concepts:

- title
- optional subtitle
- optional eyebrow
- optional left and right accessories
- `layout`: `inline` (default) puts the accessories and title on one row;
  `stacked` gives the accessories a row of their own above a full-width title
  (Search Cards, the follower/following lists). Prefer `stacked` wherever the
  title can be long — inline splits the row three ways, so a long title wraps
  early against the accessories.
- optional `testID`, and `accessoryTestID` for the stacked accessory row

### SectionHeader

File: `src/components/section-header.tsx`

Use for collapsible or action-bearing section headers.

Current API concepts:

- title
- optional subtitle
- optional count text
- optional right-side action
- optional collapse/expand interaction
- size:
  - `default`: Figma Title-medium (`titleMedium`, 19/600) for top-level page sections; count in `bodyMedium`; action label in `label`
  - `compact`: Figma Title-small (`titleSmall`, 17/600) for a heading inside a page (e.g. the Watchlist Deals band); count in `captionMedium` gray-600, baseline-aligned with the title
- optional `titleAccessory`: a small non-text mark (e.g. an unread dot) rendered between the title and the count, vertically centred
- optional `uppercase`: sets the title and the action label in capitals, as the Figma frames draw section headers ("SEALED PRODUCTS" / "SEE ALL", "TOP TRENDS"). Opt-in per call site; the count and subtitle keep their casing
- with a `testID`, the parts carry `${testID}-title-row`, `${testID}-title`, `${testID}-count`

Casing rule for every primitive with an `uppercase` option (`Button`, `PillButton`, `PageTabs`, `SectionHeader`, `Badge`, `ScreenHeader` eyebrow, `TextField` label, the collection meta lines in `CardListRow` / `InventoryCardTile`): the capitals are applied to the **string** (`label.toUpperCase()`), never via `textTransform: 'uppercase'`. iOS measures a `Text` from the untransformed string, so a one-line, row-flexed or content-sized label renders the wider capitals into a box sized for the source and clips or ellipsizes. Screens should follow the same rule.

### SectionEyebrowHeader

File: `src/components/section-eyebrow-header.tsx`

The quiet section label over show lists (Figma 7073:24909): title in `sectionEyebrow` (Medium 13, +0.39 tracking, gray-600) and an optional action (`actionLabel` + `onActionPress`, e.g. VIEW ALL) in `overlineMedium` gray-600, bottom-aligned. Both strings are uppercased in JS. With a `testID`, the action is `${testID}-action`. Use `SectionHeader` for Title-size headings; this is the eyebrow variant.

### SectionBand

File: `src/components/section-band.tsx`

Full-bleed `borderWidths.sectionBand` (4pt) gray-50 strip between page sections (Figma 7073:25126). Place it outside the page gutter; callers own the spacing around it (`style`).

### CenteredToolbar

File: `src/components/centered-toolbar.tsx`

Pushed-page toolbar (Figma 7073:25636 All Shows, 7037:20029 Trending): `leading` and `trailing` 44pt slots at the gutters (usually the app's `ChromeBackButton` and a `GlassNavBubble` filter) and a centred title (`bodyStrong`, SemiBold 15, gray-900) over an optional `subtitle` (`overline`, Regular 12, gray-500) such as "6 RESULTS", 2pt apart. Slots are fixed width so the title stays centred with either side empty. The caller handles the safe-area top inset. Parts: `${testID}-title`, `${testID}-subtitle`.

### SheetHeader

File: `src/components/sheet-header.tsx`

Use for modal, sheet, or centered top-row headers where actions flank a title.

Current API concepts:

- align:
  - `leading`
  - `center`
- optional handle (`showHandle`; when rendered it carries `testID="sheet-header-handle"`, so a surface with no dismiss gesture can assert the drag affordance is absent)
- optional leading accessory
- optional right accessory
- optional subtitle
- title style:
  - `titleStyleVariant`: `titleCompact` (default, Figma Title-medium 19) | `title` (Title-large 23)
  - `titleStyle`: a full `TextStyle` override that wins over the variant (e.g. `typography.labelStrong` for the New Post header's raw SemiBold 13)

### SheetSurface

File: `src/components/sheet-surface.tsx`

Use for the rounded-top surface of a bottom sheet (handle + padded body).

Current API concepts:

- optional handle
- tone:
  - `light` (white elevated sheet — default)
  - `dark` (gray-900 scanner sheet shown over the camera)

### PopoverSurface + usePopoverTransition

File: `src/components/animated-popover.tsx`

Use for every anchored dropdown/popover (the transparent-`Modal` menus: scanner
ADD ALL, printing / option menus, binder layout, PDP inventory "...",
inventory browser FILTER). Gives the
iOS Photos-filter-menu motion: the card grows out of its trigger with a spring
and shrinks back into it on close.

- `usePopoverTransition(visible)` — call it above the menu's
  `if (!visible) return null`. Returns `{ progress, reduceMotion, dismiss }`.
- `dismiss(after)` — animate out (~160ms ease-in), then run `after` exactly once.
  Route EVERY close path through it: backdrop `onPress`, `Modal`
  `onRequestClose` (Android back), and each row's select
  (`dismiss(() => onSelect(x))`). Taps during the exit are ignored. The parent
  still owns `visible` and unmounts the Modal when its callback runs.
- `<PopoverSurface transition origin style testID>` — replaces the menu's card
  `View`; same style/children/hit areas, plus the animated scale + opacity.
- `popoverTransformOrigin({ anchor, cardLeft, cardWidth, opensUp })` — the grow
  point: the trigger's horizontal center on the card edge facing it.
- `POPOVER_CENTER_ORIGIN` — for a small centered menu with no measured trigger
  (inventory browser FILTER menu): the card scales about its own middle.
- Motion: open spring `POPOVER_OPEN_SPRING` (damping 26 / stiffness 300 /
  mass 0.8, ~245ms, no visible bounce) from `POPOVER_MIN_SCALE` (0.3); opacity
  reaches 1 by half-way. Reduce Motion: fade only, no scale.
- Keep the Modal, backdrop `Pressable`, and pointer events as they are — only
  the card is animated.

### RadioDot

File: `src/components/radio-dot.tsx`

Use for single-select option indicators in lists and sheets (e.g. the scanner
"Scanning for" sheet). Selected = white dot with a colored ring and center (the
brand lilac by default, or `selectedColor`); unselected = light filled circle
with a gray-300 ring.

Current API concepts:

- selected
- optional size (defaults to 16; the inner dot is ~0.625× when selected)
- tone (sets the unselected fill so the dot reads on its surface):
  - `light` (white fill for light surfaces)
  - `dark` (gray-50 fill so it reads on the dark scanner sheet)
- optional `selectedColor` — overrides the selected ring + inner-dot color
  (defaults to the brand lilac). The scanner "Scanning for" sheet passes
  `colors.purple500` to match the Figma radio.

### Switch

File: `src/components/switch.tsx`

Use for a compact on/off setting row (the card page's ADD TO sheet "WATCH THIS
CARD", Figma 7108:40233 / 7174:10568). 48×24 track with a 21pt knob at a 1.5pt
inset: gray/900 when on, gray/500 at 50% when off, white knob; the knob slides
on change.

Current API concepts:

- `value` + `onValueChange(next)` — controlled
- optional `disabled` (dims to 40%, ignores taps)
- `accessibilityRole="switch"` with `checked` state; pass `accessibilityLabel`
- Native RN `Switch` is still used by older settings screens (51×31 on iOS,
  no 48×24 size); migrate them only alongside a design pass.

### Toast

File: `src/components/toast.tsx`

Lightweight, auto-dismissing transient message. Controlled via `visible`; fades
in, calls `onDismiss` after `durationMs`, then fades out. Optionally tappable as
a single primary action (e.g. the scanner's "looks like a Japanese card — tap to
switch" notice). Layout-agnostic — the consumer positions it via `style`.

Current API concepts:

- visible / message
- optional onPress (tappable primary action) + actionAccessibilityLabel
- onDismiss (fires on timeout or × tap)
- optional durationMs (defaults to 6000; 0 disables auto-dismiss)
- optional showDismiss (the × affordance; defaults to true)
- tone:
  - `dark` (default; reads over the camera)
  - `light` (elevated surface)
  - `warning` (yellow background, near-black text — for soft alerts like wrong-toggle scans)

### StateCard

File: `src/components/state-card.tsx`

Use for loading, empty, retry, and unavailable states. **Chromeless** since
2026-12-20 (owner: "super simple", no box): no border, fill, or shadow — centered
text on the page, the same look as `InlineLoader`. `variant`, `centered` and
`actionVariant` are accepted but no longer change anything.

Current API concepts:

- title (Body Medium, primary)
- message (Body, gray-600)
- `loading`: spinner over the title only, in gray-600 (message dropped)
- optional action, rendered as a brand-colored text link (no filled button)
- optional secondary text action under it (`secondaryActionLabel` +
  `onSecondaryActionPress`), for a lower-emphasis way out such as Search's
  "Show name matches instead"

### EmptyStatePrompt

File: `src/components/empty-state-prompt.tsx`

Use for a first-run / nothing-here-yet state that is an **invitation** rather
than a reported outcome: centered art, one line of copy, and a low-emphasis
`PillButton` (`soft` tone) into the action that fills the surface. No card, no
title, no solid button.

Pick `StateCard` instead when the state is a RESULT the user reads or retries
(error, unavailable, "no cards match this filter") — that one carries a title
and a retry link.

Current API concepts:

- message (one short centered line)
- optional `illustration?: ReactNode` — brand mark or art above the copy
- optional actionLabel + onActionPress (renders the soft chip)
- optional `actionIcon?: ReactNode` — glyph before the chip label
- illustration and icon are caller-owned so app-specific art stays out of the
  design system

### InlineLoader

File: `src/components/inline-loader.tsx`

Use for in-place loading: a spinner over one line of secondary copy, with no
card, border, or fill. This is the default treatment while a list/section is
fetching.

Current API concepts:

- optional label (one short line, e.g. "Fetching posts")
- size (`small` default / `large`)

### SlabFrame

File: `src/components/slab-frame.tsx`

Use to render a graded card's image inside its slab case (Figma 2609:6812).

PSA, CGC, Beckett/BGS, and TAG render as PHOTOGRAPHIC composites (the Figma
slab mocks are photos of real slabs, not vectors): the card image sits under a
bundled photo of that grader's empty slab (`assets/slabs/*-slab-template.png`,
transparent card window and blanked label), and the label text (set/name/detail
lines, grade, per-grader grade descriptor like "GEM MT"/"GEM MINT"/"MINT",
PSA's `#number`, optional cert) is drawn over the photo's blank label areas.
Fonts scale with the measured slot height, so it works from the 50×80 list
thumbnail up to grid tiles; wide values auto-shrink instead of truncating.
Per-grader geometry lives in `SLAB_TEMPLATES` in `slab-frame.tsx`; templates
are built from straight-on slab photos (BGS subgrades stay blank — we don't
hold that data).

Unknown graders keep the vector frame: a light plastic-look case border with
the grader's label band on top (grader name/wordmark left, grade right).

Size the host View to `SLAB_FRAME_ASPECT` (84:136, width ÷ height) — the
inventory grid tile, and the Ask Ekalight chat tiles/rows/chart header
(`assistant-card-art.tsx`) all do.

Current API concepts:

- `grader` — the entry's own grader; PSA/CGC/BGS ("Beckett")/TAG → their
  photographic template; unknown → neutral vector frame, never breaks
- `grade` — the label's grade numeral (+ descriptor line when the grade maps
  to one)
- `certNumber` — optional; the label's cert line (graders that print one)
- `size`: `sm` (list-row thumbnail) or `md` (grid tile) — vector path only;
  the template path measures itself
- children = the card image (absolute-fill; it is positioned into the
  template's card window)

### EkalightWordmark

File: `src/components/ekalight-wordmark.tsx`

The Ekalight horizontal brand lockup — swirl mark + "ekalight" letterforms
(Figma 3686:58352 `Ekalight_Wordmark-purple`). Vector (react-native-svg), not a
bundled PNG, so it stays crisp at any size and recolors per surface. Rendered by
`AuthScreenLayout`, so it heads every auth screen (log in, sign up, change
password).

Current API concepts:

- `height` — points tall; width follows the lockup's fixed 104.726:32 ratio.
  Defaults to 32 (the Figma toolbar size)
- `color` — glyph fill; defaults to `purple500`, the brand purple the mark ships
  in. Override for dark or single-color surfaces
- the path data is exported verbatim from Figma — do not hand-edit it; re-export
  from the source node if the mark changes

### GraderWordmark

File: `src/components/grader-wordmark.tsx`

The branded grader logo mark (official PSA/CGC/Beckett/TAG assets). Currently
used in the design-system catalog; available for meta lines/PDP if wanted.

Current API concepts:

- `grader` — the entry's grader string, normalized case-insensitively. Known
  marks: `PSA`, `CGC`, `Beckett`/`BGS`, `TAG` (official logo assets bundled in
  `assets/graders/`, nominative use). The mark is ALWAYS the entry's own grader.
- `size`: `sm` (12px-tall mark, tile meta) or `md` (16px, list rows)
- unknown graders fall back to the grader name as bold text — never breaks
- also exports `psaGradeDescriptor(grade)` (PSA-ONLY descriptor map, 10 →
  `GEM-MT`) and `hasGraderWordmark(grader)`

### CardListRow

File: `src/components/card-list-row.tsx`

Use for horizontal card-list views like Wishlist and Collections — a thumbnail
on the left, name/meta/grade in the middle, and price/trend/quantity stacked on
the right.

Current API concepts:

- `imageUrl` (renders a "CARD" placeholder when null)
- `name` (bold, single line)
- `cardNumber` + `setName` (joined as `"{cardNumber} · {setName}"`)
- optional `gradeLabel` (e.g. `"PSA 10"` or `"Near Mint"`) — always plain text
- optional `grader` + `grade` — wraps the THUMBNAIL in the `SlabFrame` case
  (the grade text line stays `gradeLabel`); always the entry's own grader
- `marketPrice` + `currencyCode` (formatted via `Intl.NumberFormat`, defaults
  to USD; hidden when null)
- optional `trendChangePercent` — signed percent stacked directly under the
  price, Robinhood-style: `+2.26%` in green400 / `-2.26%` in red400 (14
  SemiBold; the sign carries the direction, no arrow). Callers pass the
  window-scoped change percent. Exactly 0 renders a gray600 `0.00%` ("tracked
  but flat" ≠ "no data"); null/non-finite hides the line. Penny guard: when
  `marketPrice < 1` the line is suppressed entirely (a −50% on $0.04 misleads;
  pennies aren't investment content)
- optional `sparkPoints` + `sparkTrendPct` — renders a 62×22 `PriceSparkline`
  right-aligned in the price column, between the price and the % line; the sparkline tints by its
  OWN `sparkTrendPct` direction, independent of the percent line. Absent/empty
  → no sparkline, layout identical to before
- optional `trendChangeAmount` — a signed money change shown on the trend
  line instead of the percent (`"+$1.90"`, `"−$140.50"`), in `currencyCode`;
  same colors, zero and penny rules
- optional `variant="collectionList"` — the Profile collection list row
  (Figma 7259:6242): 16 × 8 padding, rows 2pt apart on gray-50
  (`borderWidths.listGap`); 58×80 image slot holding the 50:80 card 4pt in
  (slabs keep `SlabFrame`); the quality line reads `gradeLabel` AS PASSED plus
  `" · QTY n"` when `showQuantity` (`overline` Regular 12 gray-600, no box
  icon; `-quality`); the 80pt right column is price, then an 8pt
  `TrendTriangle` + the UNSIGNED amount (Label 14) and the uppercase
  `trendSuffix` (Medium 12, `-trend-suffix`, e.g. "SINCE MAR 26’"),
  green500/red500, gray at 0. The change/suffix are a step above Figma's
  13/10 on the owner's call (2026-12-08). Sparkline props are ignored.
  Default variant is unchanged for every other caller
- optional `sparkBaseline` — a reference price drawn dashed across the
  sparkline (the Watchlist's price-when-watched); `testID` suffix
  `-sparkline-baseline`
- optional `sparkTarget` — a target price drawn as a solid `targetLine` rule
  across the sparkline (with or without the baseline); `testID` suffix
  `-sparkline-target`
- optional `trendSuffix` — words after the percent (`"+18.10% since
  added"`), set in the condition line's `label` type (13 Medium) in the
  percent's color. A suffixed label hangs left from the price column's bottom edge
  (absolute, 220 wide, right-aligned) so it never widens the column and
  squeezes the name/set copy
- `quantity` (rendered as `"Qty: {n}"` at the bottom of the LEFT copy stack,
  under the grade/condition line; `showQuantity={false}` hides it)
- optional `footnote` — a second meta line rendered directly UNDER
  `"{cardNumber} · {setName}"`, in the same gray600 `label` role (the same slot
  and naming as `InventoryCardTile`'s `footnote`). This is where a caller puts a
  fact about the ROW rather than about the copy — the Watchlist's
  `"Target $40.00"` — instead of appending it to `gradeLabel`, which describes
  the condition/grade lane the price resolved on. Blank/whitespace/null renders
  nothing and the row lays out exactly as before; `testID` suffix `-footnote`
- optional `onPress` (whole row becomes a `Pressable` with button role)

### CardRailTile

File: `src/components/card-rail-tile.tsx`

A card in a horizontal rail — the PDP "More like this" rows
(docs/meta-feed-mockup/v2/SimilarV7). Presentation only; strings arrive
preformatted.

- `layout="rail"` (default): fixed `CARD_RAIL_TILE_WIDTH` (96) column — 86×120
  portrait art (radius 3, `gray200` fill without an image), then name
  (`labelStrong`), subtitle (`overline` gray-600) and price (`captionStrong`),
  each one line (Figma 6322:9014)
- `layout="feature"`: one full-width `purple50` row at `radii.lg` with the same
  art on the left, name (`titleSmall`), subtitle, price (`titleMedium`) and an
  optional `accentLabel` in `brandStrong` ("Complete the pair")

| Prop | Type | Notes |
| --- | --- | --- |
| `imageUrl` | `string \| null` | Card art |
| `name` | `string` | Required |
| `subtitle` | `string \| null` | Optional second line |
| `priceLabel` | `string \| null` | Hidden when empty |
| `layout` | `'rail' \| 'feature'` | Default `'rail'` |
| `accentLabel` | `string \| null` | `feature` only |
| `onPress` | `() => void` | Pressed state is opacity 0.7 |
| `testID` | `string` | Derives `-art`, `-image`, `-price` |

Use `InventoryCardTile` for grids and `TopMoverTile` for the Top trends rail.

### InventoryCardTile

File: `src/components/inventory-card-tile.tsx`

Use for card-grid ("card view") tiles wherever a card is shown with its art,
identity, quality, and price — the Collection card view and the Wishlist card
view both render this same tile so the two stay pixel-identical. Do not
hand-roll grid tiles in screens.

Current API concepts:

- `imageUrl` (art fills the column width inside a square frame at the card's
  real aspect ratio; "CARD" placeholder when null)
- optional `artAspect` (`'square'` default | `'card'` | `'grid'`) — `'card'` swaps the
  square art frame for the portrait trading-card ratio (0.716) with the art
  filling it, shortening the tile for dense grids (catalog search results);
  `'grid'` is a full-width slot of fixed `cardGrid.artHeight` (136) with the art
  letterboxed (Collection card view, Figma 6775:16551)
- `name`, `setName` + `cardNumber` (joined as `"{cardNumber} · {setName}"`)
- `kind` (`'raw' | 'slab'`) with `variantName`, and `conditionLabel` (raw) or
  `graderLabel` + `gradeLabel` (slab) building the quality lines;
  `showQualityLine={false}` hides just the condition/grade TEXT while keeping
  the slab-case thumbnail frame (Wishlist, where copy-specific condition isn't
  shown)
- `priceLabel` (Bold 15)
- optional `textPreset` (`'default'` | `'collection'` | `'home'`):
  - `'collection'` — Collection, Search results, inventory browser, Watchlist
    grid and COLLECTORS holdings: name `titleSmall` (SemiBold 17), number · set
    and condition/grade lines `caption` (13, grade in capitals), price
    `feedRowTitle` (Bold 15). Owner kept these sizes over Figma 6876:5039's
    smaller copy (2026-11-29).
  - `'home'` — Home → OVERVIEW TRENDING CARDS (Figma 7251:4329): collection
    spacing with name `feedRowTitle` (Bold 15), number · set `caption` (13),
    condition/grade `overline` (Regular 12, capitals), price `titleXsmallBold`
    (Bold 14)
  - `'default'` — headline 16 / Label 14 (design catalog)
  - testIDs: `-quality` (condition/grade line), `-price`
- `quantity` + `showQuantity` — count + `BoxIso` at the price row's right edge;
  `quantityIcon="leading"` puts the box before the count, as Search's grids
  draw it (Figma 6813:13630); default `trailing` (Collection, Figma 2489:6459).
  `quantityPlacement="qualityLine"` writes it out on the condition/grade line
  instead — "PSA 10 · QTY 1" / "NEAR MINT · QTY 1" (Figma 7257:4537; Home
  TRENDING CARDS and the Collection grid); with no quality text the line is
  just "QTY 1"
- optional `priceChange` (`{ direction: 'up' | 'down' | 'flat', amountLabel,
  percentLabel?, sinceLabel? }`) — a move on its own full-width line 2pt under
  the price (Figma 7257:4530): 6pt `TrendTriangle` + `"$18.40 (12%)"` in
  `overlineMedium` (Medium 12), then `sinceLabel` uppercased in `microStrong`
  (SemiBold 9) — "$3.99 (68%) SINCE MAR 26’" — green500 up / red500 down,
  gray600 with no triangle when flat. Caller formats the labels; null hides it.
  Home TRENDING CARDS and /trending (`trendingPriceChange`) and the Collection
  grid (since added) use it. testIDs: `-price-change`, `-price-change-label`,
  `-price-change-arrow-up|down`
- optional `dayChangeAmount` + `formatDayChange` — the day-over-day DOLLAR move
  as a tinted pill beside the price (Figma 1263:3132 / 1263:3381): an arrow plus
  the ABSOLUTE amount on the `deltaUp*` / `deltaDown*` ramp. Opt-in, so a screen
  with no day concept (catalog search, pickers) gets a clean tile by passing
  nothing. Null, non-finite, and exactly 0 all hide it, and the penny guard
  below applies. This is a different question from `trendChangePercent`: "what
  did this card do today, in money" vs "how is it doing over my chosen window".
  The older `tile-delta` pill removed per Figma 2489:6459 is NOT this and is not
  coming back
- optional `trendChangePercent` — window-scoped percent stacked directly under
  the price in the price row's left stack: a 12px `ArrowUp`/`ArrowDown` icon +
  `+10.46%` (14 SemiBold, matching `CardListRow`) in green400/red400. Exactly 0 renders a gray600
  `0.00%` with NO arrow ("tracked but flat" ≠ "no data"); null/non-finite
  hides the line. Callers pass the shared trend-window expression (since-added
  or 30d)
- optional `trendChangeAmount` + `formatTrendAmount` — a signed money change
  shown instead of the percent (`"▲ +$1.90"`)
- optional `trendSuffix` — words after the percent, e.g. `"since added"`,
  set in the condition line's `label` type (13 Medium) in the percent's color
- optional `marketPrice` — numeric price backing `priceLabel`, used only for
  the penny guard: `< 1` suppresses the trend line AND the day-change pill
  entirely (a −50% on $0.04 misleads; pennies aren't investment content)
- `quantity` readout at the right edge of the price row (count + box icon);
  `showQuantity={false}` hides it for surfaces with no owned-quantity concept
  (Wishlist card view)
- `isFavorite` star badge top-right; `showFavorite={false}` hides it (both
  card views); `selectable`/`selected` swaps the badge slot for a selection
  check-circle in multi-select edit mode
- `bordered={false}` renders the "plain" tile for full-bleed ruled grids where
  the container draws the dividers (both card views)
- optional `liveOnEbay` footer with `onOpenListing`
- optional `footer` (ReactNode) — full tile width under the footnote (the
  Watchlist grid used it for its target chip before the grid was removed);
  `testID` suffix `-footer`
- `onPress`, optional `onLongPress` + `delayLongPress`

### ListPaginationFooter

File: `src/components/list-pagination-footer.tsx`

Footer for long list views (Collection / Wishlist) that page in 10 rows at a
time per Figma node 669-8499.

Current API concepts:

- `canViewMore` (renders the gray `gray100` "View More" pill that reveals the
  next page; hide once every row is visible)
- `onViewMore` (reveal-next-page handler)
- optional `onBackToTop` (renders the up-chevron "Back to top" affordance)
- optional `viewMoreLabel` (defaults to `"View More"`)
- renders nothing when `!canViewMore && !onBackToTop`

### PriceSparkline

File: `src/components/price-sparkline.tsx`

Tiny inline price-trend chart (line + soft gradient fill) used wherever a row
needs a Robinhood-style mini graph — `CardListRow` (collection/wishlist rows),
the PDP price-trend list, and the Insights performance table. Promoted from
`apps/spotlight-rn/src/features/cards/components` once it hit 3+ consumers.

Current API concepts:

- `points` — market-price series, oldest → newest (a single point or flat
  series draws a centered horizontal line; empty → an empty box of the same
  size so rows stay aligned)
- optional `baseline` — reference price drawn as a gray400 dashed line and
  included in the vertical range so it stays in frame
- optional `target` — a target price drawn as a solid `targetLine` (the Ekalight purple, `EKALIGHT_PURPLE`)
  1pt rule, also kept in frame; independent of `baseline` (`-target` testID)
- optional `referenceLine` — generic horizontal reference,
  `{ value: number; dashed?: boolean; color?: string; marker?: boolean; label?: string; onPressLabel?: () => void }`. Always included in the
  vertical range, so the line is in frame even when the series never reaches
  it (a series sitting exactly on it centres the line). 1pt; `dashed` draws a
  `3 2` dash; `color` defaults to the `targetLine` token — pass a token color.
  Drawn under the price line. `-reference` testID. Prefer this to `target` in
  new code. Right-end adornments: `label?: string` draws a trading-chart price
  tag — a 16pt filled rect (radius `xs`, `xxxs` side padding) in the line's
  color with white `captionStrong` text, vertically centred on the line and
  clamped inside the chart so it never clips, right-aligned at the chart edge
  (it covers the line's end; decorative, hidden from accessibility —
  `-reference-label` / `-reference-label-text` testIDs). `onPressLabel` makes
  the tag tappable (the Watchlist row's "$40" tag opens the target sheet): it
  becomes a `Pressable` with `SPARKLINE_REFERENCE_LABEL_HIT_SLOP` (12pt above,
  below and left, 4pt right so it doesn't reach into a neighbouring column),
  dims to 0.7 while pressed, and stays hidden from accessibility — the host row
  must expose the same action as an `accessibilityAction`. Without a label,
  `marker?: boolean` draws a small filled dot instead (`-reference-marker`)
- optional `trendPct` — percent change across the series; `>= 0` tints
  `green400`, `< 0` tints `red400` (defaults to green when omitted)
- optional `width`/`height` — defaults 62×22 (the list-row size)
- optional `backgroundColor` — fill behind the chart while the SVG paints;
  defaults to `gray0` (white rows). Pass the host surface when the sparkline
  sits on a tinted card (`TopMoverTile` passes `gray50`)
- requires `react-native-svg` (already a package peer dependency)

### RollingNumber

File: `src/components/rolling-number.tsx`

Robinhood-style rolling-digit number (after Robinhood's open-source `ticker`).
Each digit is a vertical 0–9 strip clipped to one line. When `value` changes,
each strip rolls to its new digit (450ms, ease-out with a slight overshoot,
RN `Animated` on the native driver). Every non-digit character (`$ , . -`) is
static.

Current API concepts:

- `value` — a pre-formatted string (`"$3,410.00"`); the caller owns formatting
- optional `animate` (default `true`) — `false` snaps instantly; use it while
  the user scrubs a chart
- optional `style` — typography; `fontSize`/`lineHeight` set the cell height
  (when `lineHeight` is missing it is round(fontSize × 1.3))
- optional `testID`; each digit strip gets `${testID}-d${n}`, where n counts
  digits from the right
- optional `accessibilityLabel` (defaults to `value`)

Behavior:

- the first mount shows the value with no roll from zero
- cells are keyed from the RIGHT, so a width change (`$999.00` → `$1,240.00`)
  keeps the units/cents columns in place and the new leading cells simply appear
- the system Reduce Motion setting snaps, like `animate={false}`
- digits use `fontVariant: ['tabular-nums']`, and an invisible "0" sizes each
  cell, so widths stay steady while digits change
- renders as one accessible text element (`accessibilityRole="text"`), with the
  strips hidden from a11y; `allowFontScaling={false}`, as with `RollingNumberText`

`RollingNumberText` is the older variant (left-padded fixed-width columns, linear
320ms, no reduce-motion or a11y handling). Use `RollingNumber` in new code.

### TopMoverTile

File: `src/components/top-mover-tile.tsx`

One card in the home "Top trends" rail (Figma 4969:4105 "Card container"): a
fixed 354×142 `gray50` tile at `radii.sm` with the card art on the left
(90×126, radius 6, `gray200` fill when there is no image) and a 232-wide
details column — name over subtitle, the signed change beside a 62×22
`PriceSparkline`, then the current price beside the "from" price. Presentation
only: every string arrives preformatted so currency/percent formatting stays in
the app.

Use it inside `TopTrendsRail`; reach for `CardListRow` for vertical lists and
`InventoryCardTile` for the collection grid.

| Prop | Type | Notes |
| --- | --- | --- |
| `imageUrl` | `string \| null` | Card art; `null` renders the `gray200` fallback fill |
| `name` | `string` | `titleSmall` gray-900, one line, tail-ellipsized |
| `subtitle` | `string` | `bodyMedium` gray-600, one line (set · number) |
| `changeLabel` | `string` | Preformatted signed percent, e.g. `+218%` |
| `changePercent` | `number \| null` | `>= 0` tints `green500`, `< 0` `red500`, `null` gray-600; also feeds the sparkline tint |
| `priceLabel` | `string` | Current price, `bodyStrong` gray-900 |
| `footnote` | `string` | One extra caption line UNDER the price — a fact about the card that is not part of its identity (the catalog search puts the game here when results span games). Renders nothing when empty; derives `-footnote` from `testID` |
| `fromLabel` | `string` | Prior price, `bodyMedium` gray-600, e.g. `from $12.95` |
| `sparkPoints` | `number[]` | Market series oldest → newest |
| `onPress` | `() => void` | Optional; pressed state is opacity 0.7 |
| `testID` | `string` | Derives `-art`, `-image`, `-change`, `-sparkline` |

Also exports `TOP_MOVER_TILE_WIDTH` (354) and `TOP_MOVER_TILE_HEIGHT` (142) so
rails and skeletons stay in step with the tile.

### TopTrendsRail

File: `src/components/top-trends-rail.tsx`

Horizontal, snapping carousel of `TopMoverTile`s (16pt gutters, 8pt between
tiles, snaps every 362pt) with an optional `TopTrendsGameChip` caption above
it. The feed's Top Trends block passes no caption and instead sets
`TopTrendsGameChip` (Figma 5768:27140 — white pill, gray-200 hairline,
`captionTiny` gray-600, label uppercased) beside its "TOP TRENDS" heading. With `autoAdvanceIntervalMs` set it moves one tile on every tick,
wrapping after the last, pausing while the user drags and resuming from
wherever they let go. Renders nothing when `items` is empty — the host screen
should not reserve space for it.

From two items up the rail LOOPS: a clone of the last tile is rendered before
the first and a clone of the first after the last, the rail rests one slot in
(`contentOffset.x = 362`), and a swipe that settles on a clone jumps
un-animated to the real tile. So a swipe forward off the last tile shows the
first, and back off the first shows the last. Clones carry no `testID`;
`onActiveIndexChange` always reports the real index.

| Prop | Type | Notes |
| --- | --- | --- |
| `caption` | `string` | Optional line above the rail, e.g. the active slide's game |
| `items` | `TopTrendsRailItem[]` | `TopMoverTileProps & { key: string }` |
| `autoAdvanceIntervalMs` | `number` | Auto-advance period; omit / 0 for a static rail |
| `onActiveIndexChange` | `(index: number) => void` | Settled slide changed (tick or swipe) |
| `testID` | `string` | Derives `-caption`, `-scroll`, `-pagination`, and `-<key>` per tile |

From two items up the rail also draws a `CarouselPagination` under itself,
centred, fed its own `autoAdvanceIntervalMs` so the active bar counts the dwell
down.

### Meta feed primitives

Shared by the Social feed blocks (Meta pulse, Hot on Ekalight, Set spotlight,
Card news — `apps/spotlight-rn/src/features/meta-feed/components`) and the Meta
/ Set / News pages. Visual target: `docs/meta-feed-mockup/*.dc.html`. All are
presentation only — strings arrive preformatted, taps are the host's call.

#### LaneTag

File: `src/components/lane-tag.tsx`. 18pt-tall uppercase RAW / GRADED marker
after a group or card name, so a raw move is never read as a slab move.

| Prop | Type | Notes |
| --- | --- | --- |
| `lane` | `'raw' \| 'graded'` | `graded` = gray900 fill + white; `raw` = gray100 fill + gray700 |
| `label` | `string` | Optional override, e.g. `PSA 10` |
| `style`, `testID` | | |

#### DeltaPill

File: `src/components/delta-pill.tsx`. Arrow-less signed change chip on the
`deltaUp*` / `deltaDown*` ramp (11/600 `chipLabel`, radius 4). Use `TrendPill`
when the design has an arrow icon.

| Prop | Type | Notes |
| --- | --- | --- |
| `label` | `string` | Preformatted, e.g. `+18.4%` / `−4.1%` |
| `changePercent` | `number \| null` | `> 0` green, `< 0` red, `0`/null gray |

The neutral (null) tone also serves a muted caveat chip beside a delta, e.g. the
Watchlist Deals row's "Few sales" next to its "26% off".
| `style`, `testID` | | Pass `alignSelf: 'flex-end'` in right-aligned columns |

#### RankBadge

File: `src/components/rank-badge.tsx`.

| Prop | Type | Notes |
| --- | --- | --- |
| `rank` | `number` | 1-based |
| `variant` | `'badge' \| 'plain'` | `badge` (default): 22pt gray900 circle, white number — over card art. `plain`: 14pt-wide bold number column for list rows |
| `style`, `testID` | | Position the badge from the host (e.g. absolute top/left 6) |

#### MetaBarRow

File: `src/components/meta-bar-row.tsx`. One rising/cooling group as a bar row
(Meta pulse v4, Meta page v4): 34×47 lead-card thumb, `feedRowTitle` name +
optional `OwnedTag` over an 8pt `gray100` track whose `green500` / `red500`
fill the HOST scales, a 48×16 `PriceSparkline`, then a 74pt column with the
`titleSmall` % (`deltaUpText` / `deltaDownText`) over the signed $ line. Rows
are unframed (10pt vertical padding); the host stacks them under a
`overline` label.

| Prop | Type | Notes |
| --- | --- | --- |
| `label` | `string` | `Vintage PSA 10 · low pop` |
| `imageUrl` | `string \| null` | Lead card; null = gray200 slot |
| `ownedLabel` | `string \| null` | `You own 4`; null = no tag |
| `barFraction` | `number` | 0…1, clamped. Scale by \|%\| over the largest \|%\| the host shows |
| `changePercent` | `number` | `>= 0` green, `< 0` red (bar, sparkline, %) |
| `changeLabel` | `string` | Preformatted, `+18.4%` |
| `valueLabel` | `string \| null` | Preformatted, `+$412k` |
| `sparkPoints` | `number[]` | Oldest → newest; empty = blank slot |
| `onPress`, `testID` | | Derives `-art`, `-owned`, `-bar`, `-spark`, `-change` |

#### MetaCalloutCard

File: `src/components/meta-callout-card.tsx`. The viewer's personal line in the
Meta pulse: `purple50` card (`radii.lg`, 14pt padding), two fanned 36×50 card
thumbs (−8° / +6°), `feedRowTitle` title with one tinted substring, and a
`captionMedium` body.

| Prop | Type | Notes |
| --- | --- | --- |
| `title` | `string` | `Your vintage is up +$312 this week` |
| `highlight` | `string \| null` | Substring tinted by `highlightTone` (`+$312`); ignored if absent |
| `highlightTone` | `'up' \| 'down'` | Default `up` |
| `body` | `string \| null` | |
| `imageUrls` | `string[]` | First two are drawn; empty = no art |
| `onPress`, `testID` | | Derives `-art`, `-title` |

#### OwnedTag

File: `src/components/owned-tag.tsx`. 20pt `purple50` pill with a `brandStrong`
`chipLabel` label — `You own 4` on bar rows, `In your collection` on card rows.
Props: `label`, `style`, `testID`.

#### Checkbox

File: `src/components/checkbox.tsx`. Display-only square checkbox
(`accessibilityRole="checkbox"`). Checked = solid `brandStrong` fill (the
primary-Button purple) with a white check; unchecked = white box, gray-300
border. `tone="overlay"` adds a 1.5pt white ring + `shadows.halo` so it reads
on card art (the set page's owned marker).
`variant="dark"` fills the checked box gray-900 instead (Search filter sheet
checklists, Figma 6808:13374).
Props: `checked`, `size` (default 20), `tone` (`plain` | `overlay`), `variant`
(`brand` | `dark`), `accessibilityLabel`, `style`, `testID` (derives `-check`).

#### CalendarEventRow

File: `src/components/calendar-event-row.tsx`. One upcoming date ("Coming up"
block and page): a `gray50` date tile (`chipLabel` month over the day), the title,
and a kind chip tinted by `kindTone` (release `deltaUpSurface`, ban list
`deltaDownSurface`, reveal `purple50`, event `gray100`).

| Prop | Type | Notes |
| --- | --- | --- |
| `monthLabel`, `dayLabel` | `string` | `SEP`, `26` |
| `title`, `kindLabel` | `string` | |
| `kindTone` | `'release' \| 'ban_list' \| 'reveal' \| 'event'` | |
| `subtitle` | `string \| null` | `full` only |
| `variant` | `'compact' \| 'full'` | `compact` (feed): 44pt tile, title, chip right. `full` (page): 50pt tile, chip over title over subtitle |
| `divider` | `boolean` | 0.5pt gray300 rule UNDER the row |
| `onPress`, `testID` | | Derives `-date`, `-kind` |

#### RankedCardRow

File: `src/components/ranked-card-row.tsx`. Numbered row for top-N lists
(Set spotlight): `RankBadge` plain, 36×50 art, name (+ optional `LaneTag`) over
subtitle, `priceCaption` price over an optional `DeltaPill`.

| Prop | Type | Notes |
| --- | --- | --- |
| `rank` | `number` | |
| `imageUrl` | `string \| null` | null = gray200 fill |
| `name`, `subtitle`, `priceLabel` | `string` | Preformatted |
| `changeLabel`, `changePercent` | `string \| null`, `number \| null` | Omit for no pill |
| `tag` | `{ lane, label? } \| null` | e.g. `{ lane: 'graded', label: 'PSA 10' }` |
| `divider` | `boolean` | 0.5pt gray300 rule UNDER the row (all but the last) |
| `onPress`, `testID` | | Derives `-change` |

#### NewsRow

File: `src/components/news-row.tsx`. Headline row: `cardMetaStrong` source ·
age, `bodyMedium` headline (≤ 3 lines), outlined tag chips, 72×72 thumbnail on
the right. Headline + source + thumbnail only — never article text.

| Prop | Type | Notes |
| --- | --- | --- |
| `sourceLabel` | `string` | `PokéBeach · 2h` |
| `title` | `string` | |
| `tags` | `string[]` | Chips; empty = no chip row |
| `imageUrl` | `string \| null` | null = gray200 square |
| `divider` | `boolean` | 0.5pt gray300 rule UNDER the row |
| `onPress`, `testID` | | Role `link`; derives `-thumb` |

#### VideoTile

File: `src/components/video-tile.tsx`. Video in a horizontal rail: 232×130
thumbnail (gray800 fallback) with a 40pt `mediaPlayButton` circle and a
`mediaScrim` duration badge, then title (≤ 2 lines) and meta. Exports
`VIDEO_TILE_WIDTH` (232).

| Prop | Type | Notes |
| --- | --- | --- |
| `title`, `metaLabel` | `string` | `PokeRev · 212K views · 3d` |
| `durationLabel` | `string \| null` | `18:42`; omitted = no badge |
| `imageUrl` | `string \| null` | |
| `width` | `number` | Default 232; thumbnail keeps the ratio |
| `onPress`, `testID` | | Role `link`; derives `-thumb`, `-duration` |

### CarouselPagination

File: `src/components/carousel-pagination.tsx`

Carousel position indicator (Figma 5085:15541). The active slide is a 24x6
gray-200 track carrying a gray-500 fill; every other slide is a 6pt gray-200
dot, 4pt apart. Renders nothing below two slides.

The fill SWEEPS across the track over `dwellMs`, restarting on every settle, so
next to an auto-advancing carousel the bar reads as a countdown to the next
slide rather than as a wider dot. It is native-driven (a `scaleX` anchored
left), so it never competes with the host list's scrolling. With `dwellMs` at 0
the fill sits solid and the indicator degrades to the ordinary pill-and-dots
shape.

| Prop | Type | Notes |
| --- | --- | --- |
| `count` | `number` | Slides; under 2 renders `null` |
| `activeIndex` | `number` | Which slide is showing |
| `dwellMs` | `number` | Auto-advance period driving the fill; omit / 0 = solid |
| `testID` | `string` | Derives `-dot-<i>`, `-active-<i>`, `-fill` |

`carouselPaginationWidth(count)` returns the indicator's width for callers that
need to reserve space.

### FollowButton

File: `src/components/follow-button.tsx`

Follow control for a person the viewer has come across — a feed author, a search
result (Figma 5080:6921, 65x30).

`following={false}` is a pressable white button with a gray-200 border and a
gray-600 "FOLLOW"; `following={true}` is borderless gray-50 fill, gray-900
"FOLLOWING" (Figma 5768:27191). ONE-WAY UNLESS `onUnfollow` is passed: without
it the followed state is a plain, inert `View` (it reads as settled rather than
as a broken or greyed-out button). The Social feed passes `onUnfollow` (Figma
6642:5448), making FOLLOWING the way out; the caller owns any confirmation.

| Prop | Type | Notes |
| --- | --- | --- |
| `following` | `boolean` | Which of the two states to draw |
| `onPress` | `() => void` | Fires only from the un-followed state |
| `onUnfollow` | `() => void` | Makes the followed state pressable; omitted, it is inert |
| `tone` | `'default' \| 'onDark'` | `onDark` draws the settled state gray-700 with a white label for a black backdrop (Figma 6322:8416) |
| `personLabel` | `string` | Name for the accessibility label ("Follow Jamie") |
| `testID` | `string` | |

### ScrollToTopButton

File: `src/components/scroll-to-top-button.tsx`

Floating "Back to top" button per Figma node 1252-1335: a 40x40 `gray100`
rounded (`radii.sm`) square with a `gray800` up arrow. Meant to appear once the
user scrolls past the initial viewport and scroll the list back to the top on
press.

Current API concepts:

- `visible` (fades / slides the button in or out; while hidden it is
  `pointerEvents: 'none'` so it never blocks touches)
- `onPress` (scroll-to-top handler)
- optional `accessibilityLabel` (defaults to `"Back to top"`)
- optional `style` — the consumer owns absolute positioning (e.g. the app's
  `ScrollToTopFab` stacks it above the `+` add FAB) and scroll tracking

### SurfaceCard

File: `src/components/surface-card.tsx`

Use for elevated surfaces and container shells.

Current API concepts:

- variants:
  - `elevated`
  - `muted`
  - `field`

### PricePositionBar

File: `src/components/price-position-bar.tsx`

Use for "cheap or pricey": where today's price sits inside its recent low ↔ high
range (PDP under the price; Market Analytics' Bargain board). Neutral colors on
purpose — position is context, not a buy/sell signal, and the copy never predicts.

- `percentile` — 0–100 (clamped, NaN → 50 via the exported `clampPercentile`); the purple500 marker (white ring) sits at that fraction of a gray200 pill track, inset by half a dot so it never overhangs the ends
- `label` — defaults to `pricePositionLabel(percentile)`: thirds → "Cheaper than usual" / "Mid-range" / "Pricier than usual"; pass an override for a surface-specific phrasing ("Near its recent low")
- `detail` — right of the label (md only), e.g. "Past 3 months range" (the server's window label)
- `lowLabel` / `highLabel` — preformatted prices under the track ends (md only)
- `size`: `'md'` (default: captionMedium label, 6pt track, 14pt marker, end prices) | `'sm'` (overline label, 4pt track, 10pt marker — rail tiles)
- one accessible element; `accessibilityLabel` reads "label. Low …. High …. detail"; test ids `${testID}-label|-detail|-track|-marker|-low|-high`

### TargetDistanceBar / TargetProgressRing / TargetStatePill

File: `src/components/target-progress.tsx`

Watchlist price targets: "how close am I to my price?". State colors come from
the `target*` tokens — `far` gray (`targetFar` / `targetFarSurface`), `close`
amber (`targetClose` / `targetCloseSurface`, within 10%), `hit` green
(`targetHit` / `targetHitSurface`); `targetStatePalette(colors, state)` returns
`{ fill, surface, text }` for callers that color their own copy.

- `TargetDistanceBar` — `fraction` 0..1 (0 = price when watched, 1 = target;
  clamped, NaN → 0 via `clampTargetFraction`) and `state`. A 4pt gray200 pill
  track filled in the state color up to a 10pt dot (white 2pt ring) at today's
  price, with a 2×10 gray600 tick marking the target at the right end. The dot
  rides a rail inset by half a dot so it never overhangs. Test ids
  `${testID}-track|-fill|-dot|-target`; optional `accessibilityLabel`
- `TargetStatePill` — compact `chipLabel` chip (radius `xs`, 6/2 padding) in
  the state's text color on its surface: "At target", "Close", "Watching"
- Neither component knows copy or money; the app composes the distance line
  ("$6 away · 13%"), momentum and listing chip around them
- `TargetProgressRing` — the list-row read of the bar: a `size` (default 14)
  SVG ring, gray200 track, filled clockwise from 12 o'clock in the state's fill
  color up to `fraction` (clamped like the bar; `hit` callers pass 1).
  Decorative (hidden from accessibility — the row carries the words). Test ids
  `${testID}` and `${testID}-fill` (absent at 0)
- Watchlist list rows (`WatchlistRow`, app-side) use `TargetProgressRing` beside
  the target price and draw the target as a dashed `referenceLine` on their own
  wide sparkline; `TargetStatePill` is still the deal band's "At your $40
  target" chip. The row shows the target as a `label`ed `referenceLine` tag
  ("$40") on its chart and a "Target $40" caption under its price pill (no
  emoji anywhere on the row)

### ProgressBar

File: `src/components/progress-bar.tsx`

Use for a completion bar (set progress on the sets list and the set page,
Figma "Collection Progress" 6552:1961). Prop-driven, tokens only.

- `value` — fraction complete, 0..1; clamped (NaN → 0, Infinity → 1) via the exported `clampProgress`
- `size`: `'md'` (6pt, default — the Figma bar) | `'sm'` (4pt) | `'lg'` (20pt at `radii.sm` — the set page header, Figma 6607:8644)
- `tone`: `'accent'` (purple500 fill, default) | `'neutral'` (gray900 fill)
- `track`: `'neutral'` (gray200, default) | `'accent'` (purple100 — the set page header)
- `label` — optional text centred in the bar ("45%", Figma 6607:8860; use with `lg`). Two-tone for legibility: a gray900 copy over the track (13.2:1 on purple100) and a white copy over the fill (4.2:1 on purple500), the white one laid out at the measured track width inside the fill (`overflow: 'hidden'`) so the colour switches exactly at the fill edge at any value, 0–100%. Dark copy `testID` `${testID}-label`, white copy `${testID}-label-on-fill` (after layout)
- track at `radii.pill` (`radii.sm` for `lg`) with `overflow: 'hidden'`; the fill is a rounded bar whose width is `value` of the track
- `accessibilityRole="progressbar"` with `accessibilityValue.now` in percent; fill has `testID` `${testID}-fill`
- Figma only draws the 100% state (track and fill both purple500), so the track color is ours

### QuantityStepper

File: `src/components/quantity-stepper.tsx`

`value` + `onChange(next)` (clamped to `min`/`max`), `disabled`, `formatValue`
for the readout ("QTY: 1").

- `variant="pill"` (default): 40pt rounded field-colored stepper with ghost `IconButton`s
- `variant="tile"`: the full-width gray100 bar under a grid tile (Figma 6425:3344): radius `radii.xs`, 10/6 padding, 10pt iconoir `Minus`/`Plus` at the ends (gray400 when disabled), `captionTinyMedium` readout centred
- testIDs: `${testID}-decrement`, `${testID}-increment`, `${testID}-value`

### PillButton

File: `src/components/pill-button.tsx`

Use for compact single-action chips and option toggles.

Current label role:

- `typography.bodyMedium` (`default` and `soft` tones) / `typography.label` (`filter` / `filled` chips, Label 14) / `typography.captionMedium` (`option` tone)
- tones:
  - `default` — brand-yellow pill (chart range pills, filter modal)
  - `filter` — white chip with a `gray300` border when inactive, solid gray900 with white label when selected (catalog, meta, news)
  - `filled` — the same chip without a border: `gray100` when inactive (Collection / Insights / Wishlist, Figma 5722:21551)
  - `soft` — borderless gray-50 chip at radius 8 used inside `EmptyStatePrompt` ("Scan to add"); a suggestion, not a toggle, so it ignores `selected`
  - `option` — compact 24pt printing/variant chip at radius 8 (8/4 padding) for the scanner change-card rail: gray-50 when unselected, purple500 with a white label when selected
  - `brand` — small purple500 tag chip with a `gray0` `typography.chipLabel` (11/600) label, 6/2 padding, capsule radius (`radii.pill`), sized to its content. Always filled (ignores `selected`); pressable only when `onPress` is set. Pair with `uppercase`. Used for a show post's type (SELLING / BUYING / LOOKING FOR) on post cards
- `leading?: ReactNode` — optional icon before the label (e.g. the Insights Likes heart / Price arrows); caller owns the icon color so it can follow `selected`
- `trailing?: ReactNode` — optional icon after the label (the Collection PRICE / DATE sort-direction arrows, Figma 6502:7752); same color contract as `leading`
- `size` (`filter` / `filled` / `secondary` only): `md` (default, 16 a side) or `sm` (12 a side — the Search filter sheet's option chips, Figma 6808:13342); `xs` is `sm` with 7 vertical padding and no 32 min height (Search filter sheet, Figma 6808:13145)
- `labelRole="overline"`: Regular 12 (`typography.overline`) chip label, paired with `size="xs"` in the Search filter sheet
- `outline` (`filter` only): `subtle` (default, `gray200` inactive stroke) or `strong` (`gray900` 1pt inactive stroke — white chip with a black outline; the Watchlist chip row)

### CountBadge

File: `src/components/count-badge.tsx`

A 16pt purple500 count (`typography.countBadge`, SemiBold 10, white) pinned to a
control's corner — Search's filter button shows how many filters are on (Figma
6813:15745). Renders nothing at 0; the caller positions it.

### AppliedFilterChips

File: `src/components/applied-filter-chips.tsx`

The removable applied-filter row under a search + filter row (Figma 6813:15734;
chips 6813:15735 / 6813:15738 / 6935:1887). One white pill per filter: `gray200`
1pt border, pill radius, 10/6 padding, `typography.overline` `gray900` label and
a 16pt `gray400` `Xmark` 8 to its right; chips 8 apart in a horizontal scroller.
Tapping a chip calls `onRemove(chip.id)`. Renders nothing when `chips` is empty.
`inset` pads the scroll content (pass `layout.pageGutter` when the row bleeds
edge to edge). Used by Search results and the Watchlist.

### SegmentedControl

File: `src/components/segmented-control.tsx`

Use for mutually exclusive short option groups.

Current label role:

- `typography.bodyMedium` (`sm` / `md` / `lg`); `typography.captionMedium` for `size="scanner"`; `tone="muted"` is 13pt — `typography.labelStrong` (SemiBold) selected, `typography.caption` (Regular) unselected (Figma 6876:4274)
- tones: `default` (brand pill), `inverted` (gray100 track, white selected segment, radius 12/10), `muted` (the same at radius 8/6 — Search filter CONDITION, Figma 6797:11920)
- sizes: `sm` (4 track padding, 8/6 segment padding) / `md` / `lg` / `scanner`

### PageTabs

File: `src/components/page-tabs.tsx`

Use for the page-level tab bar that switches a profile or screen between views
(e.g. Collection / For Sale / Activity).

Current API concepts:

- centered, content-width tabs with a 40px gap (Figma 3184-17337) — not full-width `flex: 1` tabs
- `align="gutter"`: left-aligned with a 16 inset, 16 between tabs and 12 per tab (Figma Social 6322:8030)
- `align="gutter-center"`: `gutter` spacing with the row centred (Events)
- `align="gutter-flush"`: `gutter` with the tab boxes touching — 24 word to word (Figma Social 6769:6887)
- `align="text"`: bare words 16 apart on the 16 gutter, no tab padding; with `indicator="none"` no underline box is drawn (Search rail, Figma 7021:18626)
- `labelSize="label"`: SemiBold 14 (`titleXsmall`) gray-900 active, Medium 14 (`label`) gray-500 inactive (Search rail)
- active tab: `bodyMedium` / `textPrimary` with a 2px `textPrimary` underline hugging the label
- inactive tab: `body` / `textSecondary`, no underline
- a full-bleed `gray200` rail runs edge to edge under all tabs; the active underline shares its
  baseline and paints over it. The rail is **not** inset by the page gutter, so render `PageTabs`
  full-bleed rather than inside a horizontally padded wrapper.
- `size="compact"` — the Figma "Collection Tabs" rail (5862:6907, Events region tabs): 14/500
  labels boxed by 16pt side padding, 6pt word-to-underline, inactive `gray500`, on a `gray100`
  rail; always left-aligned on the page gutter
- `scrollable` — wraps the row in a horizontal `ScrollView` for sets that can outgrow the screen
- `indicator="none"` — no underline and no rail; the active tab is marked by weight and colour
  only (Social hub, Figma 6597:3462). The underline's 2pt box stays, transparent, so height is unchanged
- `variant="underline"` — the 2026-11 redesign's tab rail (Figma 6642:6010, profile COLLECTION /
  MASTER SET / WATCHLIST): Caption 13 labels — active `captionMedium` gray-900 with a 2pt gray-900
  underline spanning the tab box (label + 12 per side), inactive `caption` gray-600 — on a
  full-width gray-300 hairline (`borderWidths.ruleSnapped`, Figma 0.5pt). Defaults to the
  left-packed layout (`align="gutter"`: 16 inset, 16 between tab boxes, 8 word-to-underline).
  Pair with `uppercase` for the Figma capitals. The surrounding top padding (24 in Figma) belongs
  to the consumer, as with every other variant:

  ```tsx
  <PageTabs variant="underline" uppercase tabs={TABS} value={tab} onChange={setTab} />
  ```

### FloatingBottomNav

File: `src/components/floating-bottom-nav.tsx`

Use for shared bottom navigation chrome.

Current behavior:

- default surface uses a frosted/glass capsule shell with a soft selected segment treatment
- scanner surface keeps the tighter, darker scanner-specific treatment

### GlassSurface

File: `src/components/glass-surface.tsx`

A background shell that renders the real native iOS 26 "Liquid Glass" material
(`expo-glass-effect`'s `GlassView` / `UIGlassEffect`) when it is genuinely
available, and a plain solid `View` otherwise.

Current behavior:

- iOS 26 (device on iOS 26 **and** binary compiled with the Xcode-26 SDK) →
  real Liquid Glass material
- every other target (Android, iOS < 26, glass disabled via accessibility) →
  a solid `View` in the required `fallbackColor` prop — pass the surface's
  existing token color so the fallback is byte-identical to today's look
- deliberately has **no** `BlurView`/`rgba` branch: a frosted-blur knockoff
  reads as a non-native imitation (a prior attempt shipped that and was reverted)
- caller owns the shape (radius, size, overflow clip) via `style`
- `isLiquidGlassAvailable()` is re-exported here so screens can gate their own
  layout (e.g. pinning a header so content scrolls under the glass) without
  importing `expo-glass-effect` directly
- `glassEffectStyle` prop selects the material variant: `regular` (frosted,
  default) or `clear` (more transparent — content genuinely shows through;
  used by the floating `BottomTabBar` pill for the Reddit-style look, whose
  base is fully transparent on real glass so the material isn't backed by a
  solid fill)
- glass only appears via a fresh native build, never OTA

### GlassButtonGroup

File: `src/components/glass-button-group.tsx`

Two or more toolbar controls sharing ONE glass surface — the trailing
delete/share pair on card detail, and edit/share on your profile
(Figma 3686:55167, 3670:47454). Built on `GlassSurface`, so real iOS 26 Liquid
Glass, and a solid fallback everywhere else.

The point is that it is one surface, not two. Each control in its own bubble
reads as unrelated buttons that happen to sit next to each other; a single pill
reads as one set of actions, which is what they are.

- 40pt tall, `radii.pill`, `paddingHorizontal: 6`, `gap: 6` — level with
  `glassNavBubbleSizes.compact` and the 40pt search pill
- children should be 36pt and carry NO fill of their own — pass
  `IconButton variant="ghost"`. A filled child puts a circle inside a pill,
  which is the look this exists to remove. `glassButtonGroupControlSize`
  exports the 36 so callers do not hard-code it
- also valid with a SINGLE child: that is how a lone back button stays in the
  same material as the group opposite it, instead of one bar carrying two
  different chrome styles
- `fallbackColor` defaults to `canvasElevated` (white) — the SAME fallback
  `GlassNavBubble` uses, plus `shadows.card` when there is no real glass, since
  white on a white page needs a raised edge to be visible at all. It defaulted
  to `gray50` until 2026-08-11, which left Android drawing a white menu bubble
  beside a grey action pill on the Wishlist bar and a grey back/delete/share on
  card detail. Pass a colour explicitly for anything that is not a white page
  (the scanner does)
- `glassButtonGroupHeight`, `glassButtonGroupControlSize`,
  `glassButtonGroupPaddingHorizontal` and `glassButtonGroupGap` are the
  canonical compact grouped-toolbar geometry — `GlassNavBubbleGroup`'s
  `compact` size reads them rather than restating 6/6/36/40, because bar
  layouts are solved from those exact numbers and two copies could silently
  disagree

### GlassNavBubble

File: `src/components/glass-nav-bubble.tsx`

The shared floating circular nav button used by the Home top bar, the scanner
viewfinder, and the Wishlist header. Built on `GlassSurface`, so real
iOS 26 Liquid Glass (`regular` material) sits behind the glyph and everything
else gets a solid, honest fallback — never a blur/rgba imitation.

Props:

- `accessibilityLabel` (required), `children` (the glyph), `onPress`
- `size`: `'small'` (32pt — dense chrome over a live surface, e.g. the scanner),
  `'compact'` (40pt — a bubble sharing a compact top bar with other 40pt
  controls, e.g. the Wishlist header; the 8pt `hitSlop` carries it back over the
  44pt touch minimum), or `'medium'` (44pt, the default — the standalone
  floating bubble AND every control in the Home/profile top bar, Figma
  4299:94902)
  - **Match the bar you are in.** The Home/profile bar is a 44pt row
    (`medium`); the Wishlist bar is still a 40pt row (`compact`). A bubble 4pt
    taller than everything beside it is exactly what the Wishlist header once
    did next to its own `EditDoneButton`.
- `surface`: describes what is UNDERNEATH, not the glass material —
  `'onLight'` (default) or `'onDark'`
- `disabled`, `style` (positioning is caller-owned), `testID`
- `glassNavBubbleSizes` is exported so screens can lay bubbles out from the token
  (Collection offsets each corner bubble by `diameter + gap`)

Why `surface` instead of a raw `glassColorScheme`:

- `glassColorScheme="auto"` follows the SYSTEM light/dark setting, which says
  nothing about the backdrop. On the scanner the system can be in light mode
  while the camera feed is near-black, and a light material washes out into an
  opaque white puck.
- `onDark` therefore pins the material to `dark`; `onLight` keeps `auto`, because
  those bubbles sit beside UIKit's own native tab bar (system-driven glass we do
  not get to configure, so our chrome has to meet it).

Non-glass fallbacks (Android, iOS < 26, glass disabled for accessibility):

- `onLight` → solid `canvasElevated` circle with the `shadows.card` lift
- `onDark` → transparent fill with a 1pt `gray0` hairline ring and no shadow. A
  solid light circle would punch a bright hole in the viewfinder and hide the
  frame the user is aiming; there is also no lit surface for a shadow to fall on.

Icon color is never forced — the glyph is `children`, so callers pass `gray900`
on light surfaces and `gray0` on the scanner.

### GlassNavBubbleGroup

File: `src/components/glass-nav-bubble-group.tsx`

Several nav controls sharing ONE glass capsule — Home's trailing search + bell
pair (Figma 4299:94902: a single 104×44 capsule with 36pt symbol frames on a
20pt gap) and the profile toolbar's edit + share pair, i.e. Apple's iOS 26
grouped-toolbar pattern. **They are not two circles.**

- `items`: one entry per slot, left to right —
  `{ accessibilityLabel, children, onPress, disabled?, testID? }`. An ARRAY
  rather than `children`, so the primitive can size itself from the count and
  vary each slot's `hitSlop` by position; neither is possible with opaque
  children.
- `size`: `'compact'` (default) or `'medium'` — see the geometry below.
- `surface`: same meaning as on `GlassNavBubble` — what is UNDERNEATH, not the
  material. `'onLight'` (default) or `'onDark'`.
- `style` (layout is caller-owned), `testID`

Geometry, from `glassNavBubbleGroupSizes`:

- `compact` — 40pt tall, `paddingHorizontal: 6`, `gap: 6`, 36pt slots, read
  straight off `GlassButtonGroup`'s own 6/6/36/40 rather than restating them.
  `glassNavBubbleGroupMetrics` survives as an alias of this size.
- `medium` — 44pt tall, same 6pt padding and 36pt slots, but a 20pt gap
  (Figma 4299:94902), sitting level with `glassNavBubbleSizes.medium` bubbles.
- `glassNavBubbleGroupWidth(n, size?)` =
  `padding·2 + slot·n + gap·(n−1)` → **90 for two `compact` slots, 104 for two
  `medium` slots**, applied as an explicit `width`. The number is load-bearing:
  the profile toolbar closes at `16 + 44 + 8 + 197 + 8 + 104 + 16 = 393`, so
  the flexed `SearchEntryPill` only lands on its 197 if the trailing capsule is
  exactly 104.
- `hitSlop` is 8 on the OUTSIDE edges (matching a standalone `GlassNavBubble`)
  and 4 on the inside ones, which takes every 36pt slot over the 44pt touch
  minimum. On `compact` the 6pt seam between neighbours is therefore shared: a
  tap in its middle 2pt goes to the later slot. `medium`'s 20pt gap keeps the
  targets 12pt apart.

Why not `GlassButtonGroup`, which is the same shape:

- the fallback has to be `canvasElevated` + `shadows.card`, matching the
  `GlassNavBubble` at the other end of the same row; `GlassButtonGroup` falls
  back to a flat `gray50` with no lift, which beside a shadowed menu bubble
  reads as two chrome styles in one bar
- `overflow` must stay **visible** — Home's unread badge hangs off the bell at
  `top: -2, right: -2`, and `GlassButtonGroup` clips its material with
  `overflow: 'hidden'`
- it owns its pressables, so a slot's `hitSlop` can depend on whether it is on
  an outside edge; `GlassButtonGroup` takes arbitrary children and cannot know

Non-glass fallbacks are ONE capsule, never one chip per slot — `onLight` a solid
`canvasElevated` pill with the `shadows.card` lift, `onDark` a transparent pill
with a 1pt `gray0` ring. Nesting two fallback circles in a container is exactly
the "two circles in a box" look grouping exists to remove. Pressing dims the
SLOT, not the capsule, so the material never fades out from under a live
neighbour.

## Design-System Editing Rules

- Prefer editing tokens or shared primitives before patching individual screens.
- Interactive labels should use `typography.bodyMedium` (Figma Body-medium) by default — `label` for chip-style actions — unless a control is intentionally demoted into helper/meta text.
- Scanner UI is not a free-form exception. Distinct scanner surfaces should still consume shared scanner tokens and reusable primitives where possible.
- If the same visual pattern appears in multiple screens, consider whether it should move into this package.
- Prefer named props like `variant`, `size`, and `labelStyleVariant` over repeated inline style overrides.
- Avoid adding new direct `fontWeight` or `fontFamily` overrides in screens when a token or primitive can express the same intent.
- If a primitive changes in a user-visible way, update the highest-value RN tests that cover the screens using it.

## Claude-Friendly Structure

This package is intentionally structured so Claude Code can understand it quickly:

- all exports are centralized in `src/index.ts`
- all tokens live in one file
- each primitive lives in one file
- prop names are descriptive and variant-driven
- higher-level guidance lives in:
  - `docs/rn-design-system-audit-2026-04-26.md`
  - `docs/claude-design-system-integration-2026-04-26.md`

## Live Catalog

The RN app includes a hidden design-system catalog route for visual review and prompt-grounding:

- route file: `apps/spotlight-rn/src/app/(stack)/design-system.tsx`
- screen file: `apps/spotlight-rn/src/features/design-system/screens/design-system-catalog-screen.tsx`

Use that screen to inspect:

- typography roles
- current token values
- shared primitive states
- visual drift before changing production screens

## Prompt Template

When asking Claude to modify the design system, prefer a prompt shaped like:

```xml
<task>Adjust the shared RN button primitive and migrate the affected screens.</task>
<affected_tokens>typography.bodyStrong, colors.brand</affected_tokens>
<affected_primitives>Button, IconButton</affected_primitives>
<affected_screens>portfolio, inventory, sales history</affected_screens>
<constraints>Preserve existing screen behavior except for the requested visual cleanup.</constraints>
<acceptance>Use shared primitives, update tests, and avoid screen-local style drift.</acceptance>
```

For design ingestion from Figma or Claude-connected design tooling, include:

```xml
<design_source>Figma Dev Mode MCP</design_source>
<mapping_goal>translate repeated visual patterns into shared RN primitives</mapping_goal>
<token_policy>prefer token changes before one-off screen edits</token_policy>
```
