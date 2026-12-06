# "For you" card suggestions: plan (2026-12-06)

Status: **PLAN ONLY, not built.**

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
