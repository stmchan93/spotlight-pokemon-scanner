# Market Analytics: top sets, set performance, and plain-English rankings

Status: approved by owner 2026-11-27 (both phases). Building.

## Plain English

**What people want:** not just "today's top 20", but "how is *the thing I care about* doing?" — a set,
a card, their cards, or a question like "top 50 Charizard gainers in 90 days".

**What we already have**
- Backend already computes top rising/falling SETS per game + window (`setsRising` / `setsFalling`,
  ranked by the median card's % change). The app stopped showing them on 11/24.
- Set Spotlight page (`/set-spotlight/[setId]`): set value now, 7-day change, top cards, 7-day movers.
  No chart, no window choice.
- Card pages already have a 30d/90d/1y price chart.
- Smart search (one cached Claude Haiku call per new phrase, per-user daily cap, spend cap) turns text
  into filter chips. It sorts by relevance / price / newest only.
- `market_card_trends` stores each card's 30-day % change (used by catalog search sort=trending).

**What we're adding**
1. Market Analytics: a search bar on top ("Search a card, set, or ask…"), top SETS rising/falling back
   on the tab (5 shown, "Show more" to 20), tap a set → its performance, all inside the tab.
2. Set performance inside the Market tab: window toggle (7d / 30d / 90d / 1y), a FULL-SET VALUE
   chart + its % change, the typical card's % change, and the set's biggest risers / fallers.
3. Plain-English rankings: "top 50 charizard gainers 90d", "biggest losers in evolving skies this month".
   Same smart-search engine, new sorts by % change over a window; shown in the Market tab.

**Decisions (owner, 2026-11-27)**
- Chart full-set value; RANK sets by the typical (median) card's % change.
- Junk gainers removed: a card counts in any % ranking only if it was ≥ $5 at BOTH ends of the window
  and is collectible (existing `MOVERS_MIN_PRICE_USD` + `collectible()` rules).
- Costs: all reads are stored prices (no Scrydex calls). The only AI cost is the existing Haiku interpret
  call, already cached and capped.

## Contract

### 1. Top sets (existing payload, larger)
`GET /api/v1/market/analytics?game&window` — `setsRising` / `setsFalling` grow from 5 to 20 each
(`SETS_EACH = 20`, bump `PAYLOAD_SCHEMA`). Shape unchanged (`MarketSetMove`: set tile + `changePct`,
the median card's change).

### 2. Set performance (new)
`GET /api/v1/market/sets/{setId}/performance?window=7d|30d|90d|1y` (default 30d)

```jsonc
{
  "setId": "sv8", "game": "pokemon", "name": "Surging Sparks", "logoUrl": "…|null",
  "window": "90d", "windowLabel": "past 90 days", "asOf": "2026-11-26",
  "fullSetValueUsd": 1234.56,          // sum of current raw NM main prices, one per card (singles)
  "fullSetChangePct": 4.2,             // null if no comparable start; same basket as the series
  "typicalChangePct": 1.8,             // median per-card change, $5-both-ends + collectible; null if too few
  "pricedCardCount": 180, "cardCount": 191,
  "series": [{ "date": "2026-08-28", "valueUsd": 1180.10 }, …],   // ≤ 60 points, oldest first
  "risers":  [MarketCardMove…],        // ≤ 10, same tile shape as cardsRising, junk-filtered
  "fallers": [MarketCardMove…]         // ≤ 10
}
```
- Series basket = the set's cards that have a price at the window start (carry-forward ≤ the
  window's tolerance), so cards appearing mid-window don't create fake jumps. `fullSetChangePct` is
  computed on that same basket. Same-source / same-printing pairing as the movers code.
- 404 `{"error":"not_found"}` for an unknown set. Cached per (set, window) until the next price
  version token. Reads stored price history only.

### 3. Per-card moves for every window
`market_card_trends` becomes keyed `(card_id, window_days)` and stores all four windows (7/30/90/365),
with `price_usd`, `then_price_usd`, `change_pct`. Existing sort=trending keeps reading window 30.
Migration is a table rebuild inside the analytics refresh (drop + recreate if the PK is old); no
startup index builds on big tables.

### 4. Smart search: rankings by % change
Interpretation gains:
```jsonc
{ "filter": {…}, "owned": "any", "sort": "change_desc" | "change_asc" | …existing,
  "window": "7d" | "30d" | "90d" | "1y",   // only meaningful for change sorts; default 30d
  "count": 50 }                            // optional "top N", 1..100; app stops paging at N
```
- `change_desc` = gainers, `change_asc` = losers. Rows outside the junk rules are excluded (join on
  `market_card_trends` for that window, both prices ≥ $5, collectible).
- Each result row carries `trend: { window, changePct, priceThenUsd, priceNowUsd }` when the sort is a
  change sort (absent otherwise).
- Chips: "Biggest gainers · 90 days" / "Biggest losers · 30 days"; "Top 50" chip when count is set.
- Prompt examples: "top 50 charizard gainers 90 days", "what's dropping in evolving skies this month",
  "biggest movers this week" (gainers), "zard losers last year".
- Typos ("charizads") are handled by the model, as today.

### 5. App — EVERYTHING lives inside the Market Analytics tab (owner, 2026-11-27)
- Search bar on top of the tab; results render inline (matching SETS above smart-search CARDS with %
  change on change sorts; "top N" caps the list). Clearing returns to the overview. No new route.
- Top sets rising / falling sections (5 + Show more → 20).
- Tapping a set (top sets or search) opens a set-performance view INSIDE the tab (back returns):
  window toggle, full-set value + change, chart, "Typical card ±x%", risers / fallers.
- Set Spotlight page and the Search tab are unchanged. Cards still open the card page.
- Analytics: `market_search_performed` (intent, is_ranking, window, result_count — never the text),
  `market_set_opened` (`source`: top_sets | search), `set_performance_window_changed`.

## Phases
1. Top sets + set performance + search bar (cards and sets by name).
2. Rankings by % change in smart search (Market tab).
Both are being built together; ship to staging, owner tests, then prod with the next release.

## v2 (owner, 2026-11-27 evening): the tab is a market view

### Overview, top to bottom
1. Upcoming sets (unchanged).
2. Sets rising, then Sets falling: logo, name, full-set value with $ and % change, a sparkline of the
   window. Game picker + window toggle switch all of it.
3. REMOVED from the tab: Your cards that moved, Rising cards, Falling cards.

### Search = ranked by movement
- A Rising / Falling switch + the window toggle sit under the search bar while a query is active.
- A plain name ("charizard", "evolving") is ranked with NO model call: the app sends
  `interpretation = { filter: { name: <text> }, owned: 'any', sort: change_desc|change_asc, window }`
  to POST /api/v1/assistant/search (the direct-interpretation path skips the model).
- A sentence ("top 50 charizard gainers 90 days") still goes through the model; its own sort/window win
  and the switch is hidden (chips show instead).
- Sets matching the text are listed with their stats (below), sorted by the switch's direction.
- Every row: image (card art / set logo), price now, $ and % change, sparkline of the window.
- "Other matches": the plain catalog search's cards that aren't in the ranking (under $5, unpriced),
  listed plainly with no % (dedupe by cardId).

### Contract additions
A. `setsRising` / `setsFalling` entries gain `fullSetValueUsd`, `fullSetChangeUsd`, `fullSetChangePct`
   (same basket rules as /performance) and `spark: number[]` (≤ 30 points, oldest first, the basket's
   full-set value). Ranking is unchanged (typical card, `changePct`). Computed in the analytics refresh;
   bump PAYLOAD_SCHEMA.
B. Change-sort search rows: `trend` gains `spark: number[]` (≤ 30 points, oldest first, that card's
   price over the window, same source/printing as the change). Computed per page from stored history,
   cached on the price version token.
C. New `GET /api/v1/market/sets/summary?game=&window=&ids=a,b,c` (≤ 20 ids) →
   `{ "sets": [{ setId, game, name, logoUrl, fullSetValueUsd, fullSetChangeUsd, fullSetChangePct,
   typicalChangePct, spark }] }` — unknown ids omitted; reuses the /performance computation + cache.

### v2 backend as built (2026-11-27)
- A: every `setsRising` / `setsFalling` tile has `fullSetValueUsd`, `fullSetChangeUsd`, `fullSetChangePct`
  (null when the set has no priced basket) and `spark` (`[]` when none). `PAYLOAD_SCHEMA = 5`.
  `fullSetValueUsd` = every priced single now; `fullSetChangeUsd` / `fullSetChangePct` / `spark` = the
  window-start basket (so value and $ change can differ when cards were listed mid-window).
- `set_performances()` is the one computation (batched history read for many sets) behind /performance,
  /sets/summary and the tile stats. /performance also gained `fullSetChangeUsd` and `spark`.
- B: change-sort rows: `trend = { window, changePct, priceThenUsd, priceNowUsd, spark }`; `spark` is
  `[]` when no stored history. `market_card_trends` gained `source` / `variant` columns (old shape is
  dropped + refilled by the next analytics run).
- C: `GET /api/v1/market/sets/summary?game=&window=&ids=` → `{ "window": "30d", "sets": [...] }` in the
  asked order (duplicates collapsed). 400 for > 20 ids, a bad window or an unsupported game; empty `ids`
  → `sets: []`; a set of another game than `game` is omitted like an unknown id.
