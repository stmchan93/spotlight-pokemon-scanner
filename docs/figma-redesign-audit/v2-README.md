# Figma redesign re-audit v2: staging vs Section 6986:16373 (2026-12-06)

Detailed reports: [v2-search.md](v2-search.md) · [v2-home-tabs.md](v2-home-tabs.md) · [v2-profile.md](v2-profile.md) · [v2-card-detail.md](v2-card-detail.md) · [v2-scanner.md](v2-scanner.md). Owner decisions from v1 were not counted as differences.

## What changed in Figma since v1

| Frame | What it is |
|---|---|
| 7127:4906 | **Home → SOCIAL v2:** composer row, full-bleed photos (replaces 6977:9085) |
| 7132:4909 | **Card page v2:** hero button is a black `+` (replaces 6977:10549) |
| 7132:4579 | Card page with the old purple grid-plus (earlier glyph kept alongside) |
| 7174:10568 | ADD TO checked state (replaces 7108:39826) |
| 7108:40233 | ADD TO revised: solid white sheet, 48×24 switch |
| 7174:11533 | **NEW Scanner (empty tray)**, with tab bar HOME · SCAN · SEARCH · SOCIAL |
| 7127:4064 | Duplicate of Home OVERVIEW, mislabeled "SEARCH" (no new work) |

## Counts

| Area | Visible | Minor | Nit |
|---|---|---|---|
| Search | 2 | 6 | 14 |
| Home tabs | 4 | 11 | 10 |
| Profile | 1 (C1–C4) | 4 | few |
| Card page / ADD TO | 3 | 6 | 6 |
| Scanner | several | several | few |

## Fix without a decision (safe)

**Search**
- MIN/MAX label color → gray-500 (fix in the TextField primitive)
- Flare glyph → single outlined star (`EkalightAiSparkle`), also in the Home pill
- Card suggestion titles gray-700, with a 6pt gap
- Grade chips `size="xs"` (30pt)

**Card page / ADD TO**
- Switch 48×24, knob 21
- Similar-cards rail gap 16
- ADD TO header title in a 132-wide centered column
- NEW field 24pt below the header; no placeholder jump
- Placeholder and underline gray-500

**Shows (CARD SHOWS / All Shows / Overview)**
- Date/hours divider gray-700 (compact) / gray-700 (poster); compact date text gray-600
- Row and FIND MORE chevrons gray-600 at 1.25 stroke
- FIND MORE rule gray-200 at 1pt; hero stat rules 1pt
- Overview show-rail card radius 8 and line gap 6; add the bookmark there ("save from anywhere")

**Overview**
- SEALED tile: name Bold 15, price Medium 14 (grid placement only)

**Social**
- News row padding 8; text-only news rows without reactions

**Scanner (visual only; scan crop untouched)**
- Frame radius 16 (`radii.lg`), 50% dim, SINGLE chevron glyph, handle gap 10

**Other**
- `design-map.json`: refresh the node ids and stale notes (Search, Home social, Profile, Card detail, Scanner)

## Needs an owner decision

1. **Tab bar:** Scanner frame shows HOME · SCAN · SEARCH · SOCIAL; the app has HOME · SCAN · CHAT · PROFILE.
2. **Social composer:** the "+ WHATS ON YOUR MIND? 🖼" row at the top of SOCIAL replaces the floating compose button?
3. **Post photos full-bleed** (no inset or rounding) and 8pt card padding. PostCard is shared with post detail and profile.
4. **Card page add button:** black `+` (newest frames) vs purple grid-plus (today).
5. **Sheet backdrop:** 20% (Figma) vs 40% (app); this changes all sheets.
6. **Search clear ✕ while typing** (Figma shows only the flare).
7. **Filter sheet copy:** "SEARCH FILTER" vs "FILTER"; POKEMON / LORCANA vs POKÉMON / DISNEY LORCANA; drop Heavily Played and put MP before LP?
8. **"✦ GRADE COLLECTION"** plain text row (Figma) vs the "Grade my collection" button.
9. **Scanner:**
   - Plain "POKEMON EN ⌄" selector above the frame vs the pill?
   - Show ✕ / ADD ALL at 0 scans?
   - Keep "Tap to scan" and the Chat pill?
   - Frame size and position (only redraw; never change the scan crop)?
10. **FOR YOU chips:** solid black (today) vs gray-100 like the chart range pills (recommended).
11. **UPCOMING SHOWS → VIEW ALL on Overview:** switch to the CARD SHOWS tab (today) or open All Shows?
12. **Balance header spacing** 2 vs 4 (shared with Profile).
