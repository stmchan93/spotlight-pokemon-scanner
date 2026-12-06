# "For you" card suggestions: plan (2026-12-06)

Status: **BUILT 2026-12-05 (not deployed).** See "As built" at the end.

## Plain English

**What it is.** A Home row of cards **you don't own** that fit your collection, ranked, with the price movement shown on each tile. It replaces (or sits above) the generic highest-value / trending row, so every user sees a different, personal list.

**What we won't promise.** Our 9/24 backtest found that "buy the dip" and "buy what's rising" **did not make money after fees** (`docs/what-to-buy-plan-2026-09-24.md`). So the row ranks cards by **fit plus price movement**. It never says "worth buying" or "will go up", and it shows the numbers only.

**No AI sentence.** Owner decision: no generated "why" line on each card. The tiles show the rank order and the price movement. That means **no LLM in this feature**: it's plain scoring over data we already have, so the extra cost is effectively zero.

## What it looks like

```
 FOR YOU                         [DIPPING] [RISING] [ALL]   VIEW ALL
 ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
 │ [card] │ │ [card] │ │ [card] │ │ [card] │   ← ranked, best fit first
 └────────┘ └────────┘ └────────┘ └────────┘
 Eevee ex    Leafeon V   Pikachu    Lugia V
 $42 ▼18%    $12 ▼9%     $8 ▲6%     $96 ▲12%   ← price + move vs 30-day avg
```
- **Chips:** DIPPING (below its usual price), RISING (up this month), ALL (best fit). They re-sort the same candidates.
- **Tap a card:** opens the card page (watch and ADD TO live there). Long-press: Watch.
- **VIEW ALL:** opens a full ranked grid using the same CenteredToolbar + 2-up grid as Trending.
- **Price move:** shown only where we have enough history. USD only.

## What we have vs. what we need

| Have | Need |
|---|---|
| Your collection, watchlist, searches (owner-scoped) | A nightly job that builds each user's candidate list |
| Set progress (missing cards per set) | Scoring: fit × price-move, per user |
| Card similarity (`card_similar`), art tags and descriptions for every card, artists, Pokémon/characters | A `user_card_suggestions` table (user, card, rank, scores, computed_at) |
| Price history (30/90-day averages) and recent sales | One API endpoint and the Home row + VIEW ALL screen |
| eBay under-market listings (deal finder) | Analytics to measure taps, watches and adds |

## How the ranking works

**1. Candidates (cards you don't own), from:**
- **Set gaps:** missing cards from sets you're ≥50% through, closest-to-complete first.
- **Taste neighbors:** same Pokémon/character, same artist, art-similar (`card_similar`, art tags and descriptions: e.g. "cute", "eating", Arita) as cards you own or watch.
- **Watchlist neighbors:** other printings or alt arts of cards you watch.
- **Exclude:** cards you own, cards you dismissed, sealed (for now), non-USD-priced cards, and cards with no recent price.

**2. Fit score (0–1)**, a weighted sum:
- Set gap (+ bonus when it finishes a set)
- Shares a Pokémon/character with your top 10 owned
- Same artist as ≥3 of your cards
- Art-tag overlap with your collection's dominant tags (mood, scene, activity)
- In your price band (near the median value of cards you own or watch)

**3. Price signal** (numbers only):
- `move_30d` = price vs its 30-day average; `move_7d`
- Under-market eBay listing present (deal finder)
- Minimum data rule: ≥14 days of history and a recent sale, otherwise no move shown

**4. Rank:** ALL = fit. DIPPING = fit × (how far below average). RISING = fit × (how far above average). Weights are tuned on click and watch rates, not on any profit claim. Keep 30–60 cards per user.

## The job

- **Nightly**, after the price sync (3 AM PT): rebuild suggestions for users active in the last 30 days. It's DB-only: no Scrydex/eBay live calls (credit discipline), and it reads prices from the DB.
- **Incremental:** when a user adds or watches cards, mark them stale and rebuild on their next Home open (capped).
- **Cost:** CPU only. Should fit in the existing scheduled-job pattern (`run_*_vm.sh`); budget a few minutes for active users.

## Measuring it

Events:
- `for_you_viewed`
- `for_you_card_opened` {rank, chip}
- `for_you_watched`
- `for_you_added` (bought or added to a collection later)
- `for_you_dismissed`

Success means it beats the old highest-value row on card opens per Home visit and on watches/adds within 7 days. A/B behind a flag.

## Guardrails

- Copy: "Below its usual price" / "Rising" labels only; no "buy" or "worth it". Add a "Prices from recent sales. Not financial advice." line on VIEW ALL.
- Never show yen; USD only.
- Owner-scoped: suggestions never leak another user's collection.
- Dismiss ("Not interested") is respected and feeds the score down.

## Build order

1. Backend scoring + nightly job + table + endpoint (with tests).
2. Home "FOR YOU" row (chips) + VIEW ALL grid (reuse the Trending grid and toolbar).
3. Analytics + flag + A/B against the current row.
4. Later: feed the same candidates into binder ghost suggestions (`docs/binder-pages-plan-2026-12-03.md`) and Ask Ekalight ("what should I pick up for my Eevee binder under $50?").


## As built (2026-12-05)

**Backend** — `backend/for_you.py` (scoring, tables, endpoint payload, nightly job).
- Tables (DDL in `for_you.ensure_schema`, mirrored in `schema.sql`, created at service start; small, empty at birth, no index on any existing table): `user_card_suggestions` (≤60 rows/owner: fit, sources, USD price, 30-day avg, move_30d, move_7d), `user_card_suggestion_state` (computed_at + inputs signature), `user_card_suggestion_feedback` (shown days + "Not interested").
- `GET /api/v1/me/for-you?mode=all|dipping|rising&limit=&cursor=` (auth required). Empty → `reason`: `guest` (anonymous), `empty_collection`, `no_suggestions`. The first page's top 4 rows count as "shown" (once per day).
- `POST /api/v1/me/for-you/dismiss {cardId}` — excluded from every later rebuild, row deleted now.
- Stale (collection/watchlist signature changed and ≥60 s since last build, or older than 30 h) → one inline FAST rebuild on the request (one at a time server-wide; a busy lock serves the stored rows).
- Flag: `FOR_YOU_ENABLED` (off → 404 `{"error":"disabled"}`, cron no-ops). ON in `.env.staging`; production unset (off) until approved.
- Nightly: `backend/run_for_you_vm.sh`, cron `FOR_YOU_LINE` in `deploy_to_vm.sh` at **12:15 UTC** (04:15 PST / 05:15 PDT, after the 3 AM PT sync), both envs. Rebuilds owners with a collection active in 30 days (scans, adds, watches, card views, For You views). Manual: `run_for_you_vm.sh --owner <id>`.

**Signals** — candidates: set gaps (sets ≥50% owned, ≤6 sets × 60), watchlist neighbours (same base name + EN/JP counterpart), same Pokémon/character as top-10 owned (by name prefix + art-tag dex), `card_similar` neighbours of top owned/watched, same artist as ≥3 owned (nightly only — `cards.artist` has no index), art-tag groups sharing ≥2 of the collection's top-3 mood/scene/activity tags (rotated daily). Excluded: owned, watched, dismissed, sealed, non-USD, no price within 3 days of the newest price date, < $0.50.

**Fit weights** — set gap 0.35 × completion (+0.10 if it finishes the set), species 0.25, watch neighbour 0.20, artist 0.15 (scaled by count), art tags 0.15 × overlap, similar 0.15 × cosine, price band 0.10 (1 at the owned/watched median, 0 at 4× off). Clipped to 1. Then: ×0.85 per dismissed card of the same species (floor 0.5); shown on ≥4 days with no card-page open since first shown → ×0.85 per extra day (floor 0.4); >3 of one species → ×0.75 per extra; +0–0.04 daily jitter so near-ties rotate.

**Price signal** — main (TCGCSV) lane first, Scrydex default-raw only for non-JP USD rows. move_30d = now vs mean of the last 30 days; move_7d = now vs the newest point 7–14 days ago. Moves only with ≥14 points and no >3× single step. DIPPING = move_30d ≤ −3%, score fit × min(1, |move|/30); RISING the mirror. Kept rows = top 40 by fit + best 10 dipping + best 10 rising.

**App** — Home → OVERVIEW shows FOR YOU (chips DIPPING · RISING · ALL, 4 tiles with price + 30-day move) when the ALL list is non-empty, else TRENDING CARDS. Long-press → Watch / Not interested. VIEW ALL → `/for-you` (2-up grid, chips, "Prices from recent sales. Not financial advice."). Events: `for_you_viewed`, `for_you_card_opened`, `for_you_watched`, `for_you_dismissed`, `for_you_mode_changed`, `for_you_view_all_tapped` (surface/mode/rank/count only). `for_you_added` (later add) is not built.
