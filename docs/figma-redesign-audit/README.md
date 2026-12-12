# Figma redesign audit: Section 6986:16373 (2026-12-05)

The redesign frames in [Spotlight-App · Section 6986:16373](https://www.figma.com/design/XRUD89H31ESUrvf9fGMtjW/Spotlight-App?node-id=6986-16373), audited against the current RN app (read-only, no code changed). Detailed per-frame change tables are in the four reports:

| Report | Frames | Overall |
|---|---|---|
| [search.md](search.md) | 7021:18626, 7021:19498, 6986:16991, 6808:13145, 6797:11921 | Medium |
| [home-tabs.md](home-tabs.md) | 7104:36581, 7037:20029, 6977:9085, 7073:24819, 7073:25635 | Large (Show + Trending are redesigns) |
| [profile.md](profile.md) | 7104:36196, 7085:28416 | Collection small; Show tab large |
| [card-detail.md](card-detail.md) | 6977:10549, 7108:40233, 7108:39826, 7096:32574, 7096:34040, 7096:34487 | Page small; new "ADD TO" sheet large |

## Per screen, in one line each

| Screen | Frame | Effort | Change |
|---|---|---|---|
| Search: field focused | 7021:18626 | M | AI pill field with flare + glass back/filter bubbles; rail ALL · SINGLES · SEALED · COLLECTORS (EVENTS dropped) |
| Search: filter over field | 7021:19498 | S | Older header variant, likely superseded |
| Search: typing | 6986:16991 | M–L | Rich suggestion rows (32×45 card image, name · # · set, price) + collector rows |
| Search: filter sheet | 6808:13145 | S–M | Type-size fixes; LANGUAGE as chips |
| Grading filter | 6797:11921 | S | Already matches |
| Home → OVERVIEW | 7104:36581 | S–M | Lighter collection band, "MAIN COLLECTION ⌄" picker, TRENDING CARDS, new header style |
| Trending (VIEW ALL) | 7037:20029 | M | Centered toolbar; 2-up grid; tabs/chips move into a filter sheet |
| Home → SOCIAL | 6977:9085 | S | News row spacing/type; mostly built |
| Home → SHOW | 7073:24819 | L | Featured hero, compact rows, PAST SHOWS rail |
| All Shows (VIEW ALL) | 7073:25635 | M | New screen reusing SHOW sections |
| Profile → COLLECTION | 7104:36196 | S | Picker above balance; drop name/TOTAL row; tabs MASTERSET / SHOW; spacing |
| Profile → SHOW | 7085:28416 | L | Same hero/rows/past-shows design as Home → SHOW (share components) |
| Card page | 6977:10549 | S | Heart → purple "add" button; tile 86 vs 96; chart chip style |
| ADD TO sheet | 7108:40233 / 39826 | L | New: collections with cover + count/value, ⊕ / ✓, WATCHLIST switch |
| New collection | 7096:32574 / 34040 | S–M | Reuse picker create step; CANCEL / NEW / CREATE copy; floating NAME label |
| After CREATE | 7096:34487 | S–M | CREATE also adds the card; new collection on top, checked |

## Shared pieces (build once, use everywhere)

- **Show components:** `EventFeatureCard` (hero), compact and poster `EventListCard` variants, dark `EventTag`. Used by Home → SHOW, All Shows and Profile → SHOW.
- **Centered toolbar** (Trending, All Shows).
- **`SearchEntryPill` / `SearchField` AI variant** with a trailing flare slot.
- **Section header variants:** Bold 14 + Medium 12 VIEW ALL, and tracked Medium 13 "eyebrow".
- **Switch primitive** (none exists in the design system).
- **`SearchSuggestionRow`, 32×45 `CardThumbnail` size, PillButton Regular-12 label, PageTabs label weights.**
- **Backend:** a cover image per collection (for ADD TO), and a total count for "1,200 RESULTS" on trending.

## Fix first (no decisions needed)

- `design-map.json` points at deleted frames (6977:7996, 6977:9566). Replace them with 7104:36581 / 7073:24819, and add entries for the new frames.
- Rename "EVENTS" to "SHOW" in the Home tab rail and the profile tab (label only; keep `?tab=events` links).

## Owner decisions (2026-12-05)

- **Body text stays 14pt.** Figma's 15 is library drift; don't change the token.
- **EVENTS leaves Search.** The rail is ALL · SINGLES · SEALED · COLLECTORS.
- **Shows are saved with a bookmark, from anywhere** (cards included), replacing the heart and the "save only from the detail page" rule.
- **ADD TO ⊕ adds instantly:** 1 copy in the page's current language/variant/grade, and ✓ appears.

## Decisions needed from the owner

**App-wide**
1. **Body text 14 or 15pt?** This Figma file's "Body" style is Regular 15; app tokens are 14. Changing it resizes text everywhere.
2. **Two "Overline" styles** in Figma (Regular 12 vs Medium 11). Which is right?
3. **New card-tile type scale** (name Bold 15, price Bold 14): app-wide or Home-only?
4. **Disabled buttons:** gray-200 with a gray-500 label (as drawn) everywhere?

**Search**

5. **Is EVENTS leaving Search?** Are recent and trending searches removed?
6. **What does the AI flare in the field do?** Does it replace the clear ✕?
7. **Typing order:** cards first, then collectors? Do sets appear?
8. **Collector subtitle:** @handle, or the date that's drawn?

**Shows**

9. **Saving a show:** bookmark (as drawn) or heart (the app today)? It also reverses "save only from the detail page".
10. **Hero pick:** a featured flag or the soonest show? How many rows before VIEW ALL / SHOW MORE?
11. **Profile → SHOW:** only your saved shows, or all upcoming? Label VENDORS or TABLES?
12. **`/events` link:** open All Shows, or the Home SHOW tab?

**Card page / ADD TO**

13. **What ⊕ adds:** the page's current language, variant and grade at quantity 1? Saved immediately, or on DONE?
14. **What tapping ✓ does:** remove from that collection (with a confirm), or nothing?
15. **Target price:** after the WATCH switch, does the "set a target price" sheet still appear?
16. **Collection cover image:** how is it chosen (most valuable card, latest, user-picked)?

**Small**

17. **Labels:** MASTERSET as one word? SHOW or SHOWS?
18. **Chart chips:** outlined single pill (as drawn) or filled chips?
19. **Similar tiles:** 86 or 96 wide?
20. **Trending tiles:** keep the trend % badge? Is the owned-count badge real data?

## Suggested build order

1. **Quick wins:** design-map fixes, renames, Profile → COLLECTION, Home → OVERVIEW, Home → SOCIAL, Search filter sheet type fixes.
2. **Search:** header, rail, then rich suggestions.
3. **Shows:** shared components, then Home → SHOW, Profile → SHOW and All Shows.
4. **Trending grid** with its filter sheet.
5. **Card page ADD TO sheet:** needs the Switch primitive and collection covers.
