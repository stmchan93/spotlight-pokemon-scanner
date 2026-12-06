# Binders, ghost cards and theme search: plan (2026-12-03)

Status: **PLAN ONLY, not built.** The exception is art search step 1 (the backend), which is built and going to staging on 2026-12-03 (see "Where things stand").

## Plain English

**Problem.** The app does the work of collecting well: scanning, prices and tracking. Collecting doesn't feel *fun* yet. Over the last 30 days (PostHog, production, internal accounts excluded), 60% of active people scanned, but only 5% posted, DM'd or looked at profiles, and features like binder scan, vendor mode, grading and Ask Ekalight each reached 7% or fewer. Collectors also collect **themes** ("Pokémon eating", "rainy-day art", "every Eevee"), and today they hunt for them by hand in Reddit threads.

**The idea.** Your collection becomes a **binder**: swipeable 3×3 pages, like flipping a real binder. Cards you *want* sit in the binder as greyed-out **ghost cards** with their price, and a ghost fills in when you get the card. Binders can be built around a set or a theme, shared as an image or a flip video, and shown on your profile. Most of this reuses things we already have; it makes the existing features deeper, not a new app.

**Why people come back.** Make a binder → see the gaps (ghosts with prices) → want / buy / scan → the pocket fills (a small celebration) → share the page → friends build theirs.

## Decisions already made (owner, 2026-12-03)

| Question | Decision |
|---|---|
| What is a binder? | **Each collection is its own binder** (Main, Trade, Eevee binder...). |
| Default order | **Date added**, new cards fill the next empty pocket. Re-sort by set / value / Pokédex number / date added; **Edit mode** to drag cards between pockets and pages (custom layout is remembered). |
| Duplicates | **Each copy takes its own pocket** (3 Pikachus = 3 pockets), like a real binder. |
| Centerpiece (middle pocket) | **The user picks**; the app may suggest one. |
| Where binders show | **On the profile** (a Binder tab others can flip through), as well as in Collection. |
| Missing cards | Show a **"to complete" total**, plus the missing cards themselves as ghosts. |
| Share image | **Only cards you own** (show off, not the gaps). |
| Limits | **Unlimited binders and pages in principle; free users get a page limit, Pro unlocks more.** Exact numbers TBD. |
| How ghosts get added | **Both**: the app **suggests** cards for an empty pocket, **and** you can search for any card you want. |
| Want → social | **Wanting a card can post to the feed** ("@stephen is hunting Leafeon for his Eevee binder"). |

## What we have vs. what we need

| Already have | Need |
|---|---|
| Collections (`collections`, `deck_entries`, owner-scoped) | A pocket position per copy: binder page + slot. Duplicates = separate copies. |
| Watchlist (`card_favorites`, price targets, alerts, eBay deals) | A watchlist item can be **placed** in a binder pocket (a ghost). Unplaced items stay plain watchlist items. |
| Set progress (x/y owned per set) | **Set binders**: built from a set, in set-number order. |
| Scan → add to collection; 9-pocket binder-page scan | When an added card matches a ghost, it **fills that pocket**. Binder-page scan fills 9 pockets at once. |
| Natural-language + art search (step 1 built) | An **"add to this pocket"** sheet: suggestions + search. |
| Profile, social feed, DMs, share sheet | Binder tab on profile; a **"hunting" post** type; share image; page-flip video. |
| Rarity buckets, prices, marketplace links | "Fill this page" shopping list with buy links. |

## The pieces

### 1. Binder view (Collection → List | Binder)
Swipe between 3×3 pages. Tap the page title to rename it. Tap a card to open its page. Empty pocket: `+`. Long-press or Edit to drag.

```
┌─────────────────────────────────────┐
│ Eevee binder · Page 1     [ Edit ]  │
│  ┌───────┐ ┌───────┐ ┌ ─ ─ ─ ┐      │
│  │ Eevee │ │Vapore.│ │ ░░░░░ │      │
│  │       │ │       │ │Leafeon│      │  ← ghost (wanted)
│  └───────┘ └───────┘ └ $12.40┘      │
│  ┌ ─ ─ ─ ┐ ╔═══════╗ ┌───────┐      │
│  │ ░░░░░ │ ║ Eevee ║ │Flareon│      │
│  │Glaceon│ ║  ex   ║ │       │      │  ← centerpiece (user-picked)
│  └ $8.10 ┘ ╚═══════╝ └───────┘      │
│  ┌───────┐ ┌───────┐ ┌ ─ ─ ─ ┐      │
│  │Jolteon│ │Umbreon│    +           │  ← empty, tap to add
│  └───────┘ └───────┘ └ ─ ─ ─ ┘      │
│  6 owned · 2 wanted ($20.50)        │
│     ‹   ○ ● ○ ○   ›                 │
└─────────────────────────────────────┘
```

### 2. Ghost cards (wanted cards in pockets)
- **Adding one:** tap an empty pocket to open a sheet with a **suggested row** at the top (based on the binder's name and contents; uses art search) and **search any card** below. Tap a card and choose **Want**, and it becomes a ghost in that pocket with its current price.
- **Suggested ghosts (optional, later):** the binder shows faint suggestions in empty pockets; tap ✓ to keep, swipe ✕ to skip (never shown again).
- **Want from anywhere:** from a card page, a scan at a booth, search, or a friend's binder. The app places the ghost in the binder it fits best ("Leafeon → your Eevee binder"); the user can change it.
- **Getting it:** scan or add the card and the ghost's pocket fills (grey → color, small celebration). Price alerts work as today, because a ghost *is* a watchlist item.

### 3. Set binders that fill themselves
"New binder → From a set → Evolving Skies". The binder lays out in set order, cards you already own (in any collection) appear immediately ("You own 47 / 203"), and the rest are ghosts. To quick-add cards you own but never logged, **scan your real binder page**: 9 pockets fill at once (binder-page scan exists).

**Open design call:** set binders (and other rule-based ones like "All my Eevees", "Every Arita card") are best as **live views** over the whole collection, not cards you move in. They're always correct and need no upkeep. Hand-arranged binders (Main, Trade, Favorites) are the movable kind described in §1.

### 3b. Theme binders (start with "Cute")
Collectors keep whole binders of cute cards (owner, 2026-12-04). "New binder → From a theme → Cute / Pokémon eating / Rainy day / Sleepy". It works like a set binder: owned cards that match the theme fill in automatically (live view), and matching cards you don't own appear as suggested ghosts, cutest first. Themes can combine with a Pokémon ("cute Eevee binder"). The data already exists: the `mood` tag has `cute` on ~7,900 cards (also cozy ~500, cheerful ~5,900, funny ~1,000), but that's too broad on its own, so rank by description signals (smiling, sleeping, hugging, chubby, plush) once the p2 descriptions are complete. A "Cute" quick-tap chip on the Search landing is a cheap way to see whether people use art search at all.

### 3c. Custom master sets (collect toward them like a game)
A checklist that isn't a real set, which anyone can collect toward (owner, 2026-12-04).
- **Made by Ekalight, on a regular cadence:** "Every Eevee ever", "Cute Kanto", "Pokémon eating", "Arita's beaches", "Shiny cameos". A new one each month gives people a reason to come back.
- **Made by collectors:** someone publishes "My Pikachu-with-hats set", others **follow it and collect toward it**, and the creator gets credit ("212 people are chasing @stephen's set").
- **The game part:** completion % and progress bar (like set progress), rare "chase" slots, a badge and profile flex on completion, and leaderboards among friends or "first 10 to complete".
- **Under the hood** it's a theme binder (3b) with a fixed card list, so it reuses the binder, ghost, share and art-search work. Custom sets are content only Ekalight has; community-made ones mean users create the reasons to keep collecting.

### 3d. Making buying effortless
Ghosts already say exactly what someone wants; this goes from "want" to "own" in one tap.
- **"Buy the missing cards" for a binder or custom set.** TCGplayer **Mass Entry** takes one line per card (`quantity name [set code] [number]`; leaving out the number means any art is fine) and builds a cart from the cheapest sellers ([help article](https://help.tcgplayer.com/hc/en-us/articles/360055768913-Getting-Started-With-Mass-Entry)). Third-party deck tools already open Mass Entry with cards pre-filled and say they earn a small kickback, so a pre-filled link plus affiliate tracking looks possible. **Unverified:** the exact URL format and the affiliate program terms. Inspect a "Buy Deck" button's URL or ask TCGplayer partnerships before building.
- **Price alerts on ghosts** (already exist through the watchlist): "Leafeon for your Eevee binder just dropped to $9."
- **At shows:** "3 vendors here have cards from your Cute binder" (booth posts plus want matching).
- **From other collectors:** "hunting" posts (§4) and trade-binder matching.
- **Later:** wants become real demand for shops' buylists and inventory (`docs/marketplace-business-plan-2026-07-07.txt`).

**The loop:** custom sets create wants → wants become ghosts → a one-tap buy → the binder fills → it gets shared → someone new starts the set. Affiliate clicks are a revenue path.

### 4. "Hunting" posts (want → social)
```
┌─────────────────────────────────────┐
│ 🔍 @stephen is hunting              │
│ ┌────┐ Leafeon VMAX (Alt Art)       │
│ │░░░░│ Evolving Skies · ~$310       │
│ └────┘ for his Eevee binder (8/9!)  │
│ [ I have one ]   [ ♡ ]              │
└─────────────────────────────────────┘
```
**"I have one"** opens a DM with the card attached (a path to a trade or sale). Posting is opt-in, per want or as one setting. Later: "2 people you follow own this card", only from public binders.

### 5. Fill this page
For one page: "4 missing · ~$46.80", with each card's cheapest price and TCGplayer/eBay links, plus **"Post Looking For"** to send all 4 to the feed. Buying one fills its ghost.

### 6. At a show: My wants
Every ghost across all binders with prices and a total. Scanning a card at a booth that's on your list shows **"★ On your list"**, and adding it fills the ghost.

### 7. Sharing
- **Page image** (owned cards only, theme or page name, @handle, Ekalight mark).
- **Page-flip video** for Instagram and TikTok. Collectors already post binder flips, so this spreads organically.
- **Completion card** ("Evolving Skies 203/203 ✓").
- **Public binder web link** that anyone can flip through; "Get Ekalight to build yours" for growth.

### 8. Keep building on it (later)
Finished page → shiny border; finished binder → profile badge. Binder covers and styles (Pro perk). Follow someone's binder. Shared binders (two friends chase one set). Trade binder ↔ someone's wants matching.

## Suggested build order
1. **Binder view over existing collections** (date-added order, duplicates as separate pockets, rename pages, swipe). No ghosts yet.
2. **Ghosts**: the pocket sheet (suggestions + search), watchlist items placed in pockets, fill-on-scan.
3. **Set binders** (live view) plus binder-page scan to fill 9 at once.
4. **Sharing**: page image, then the flip video.
5. **Hunting posts** and "I have one" DMs; **My wants** at shows.
6. Profile binder tab, then milestones, covers and Pro limits.

## Where things stand (2026-12-03)

**Art search step 1 (backend) is built.** Objects searchable; `art_text` matches each card's art description (FTS5, built offline); a new `generation` filter ("Kanto" = Gen 1); Rainbow Rare foils no longer swamp "rainbow". Tests: 4,211 OK. Eval harness: `qa/art-search-eval/` + `backend/tools/eval_art_search.py`. Scores on the owner's 6 Reddit themes (partial lists; recall on listed cards only):

| Theme | Status |
|---|---|
| Eating food | Good (Gulpin cake IR #1; 3 of 4 named cards in the top ~50) |
| Rainbow in art | Good (real rainbows; ordering needs tie-breaks) |
| Kanto illustration rares | Works (named misses aren't IR/SIR in the catalog) |
| Nu-metal hands | Plausible; weak labels |
| Multiple forms | **Not yet.** Descriptions mention it but not in shared words. |
| Shiny in background | **Not yet.** The tagger never recorded shininess. |

**Re-tag to fix the last two (priced, not run).** The cost basis is the spec's Sonnet estimate of $170–280 for the full 44k catalog (≈ $0.004–0.006 per card, Batch API). Add a `shiny` flag per appearing Pokémon and a "same species, different forms" marker, then re-tag only the cards that can have them:

| Scope | Cards | Est. cost | Catches |
|---|---|---|---|
| Narrow: background/cameo/secondary Pokémon, group shots, 2+ Pokémon | 3,542 | ~$15–25 | Shiny cameos; multi-species art. **Misses same-species forms** (e.g. Raichu + Alolan Raichu collapse to one Pokémon tag). |
| **Medium (recommended):** narrow + descriptions naming several subjects ("and a", "two", "several", "multiple") | ~10–12k | ~$45–75 | Adds most same-species multi-form cards |
| Full re-tag | 44,113 | ~$170–280 | Everything, refreshes all tags |

First run the new prompt on ~50 known positives and negatives from the eval (well under $1) to confirm the model can actually see shininess and forms before paying for a batch.

**Production.** Code ships with a normal production deploy, but **the art tags are data, not code**: they live in the staging DB (`card_art_*` tables, 44,113 groups) and the deploy excludes `./data`. Production needs a separate step: copy the art tables from staging to prod (they're keyed by card_id, and the catalogs match) or run the tagger against prod, then build the text index (`tag_card_art.py --build-text-index`). Without the tables, art search falls back to plain search instead of erroring. Not yet confirmed whether prod already has the tables.
