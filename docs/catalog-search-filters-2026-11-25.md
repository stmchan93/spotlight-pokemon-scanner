# Catalog search filters (2026-11-25)

`GET /api/v1/cards/search` gains optional filter and sort params. With none of
them present the endpoint behaves exactly as before; the only change is one
new field on each result, `displayPrice`.

Code: `backend/search_price_index.py` (filters, price facets, stored index),
`SpotlightScanService._filtered_search` / `_filtered_browse` in
`backend/server.py`, `search_sealed_products_filtered` in
`backend/sealed_products.py`. Tests: `backend/tests/test_catalog_search_filters.py`.

## Request params (all optional)

Existing params are unchanged: `q`, `limit`, `offset`, `game`, `rarityBucket`, `kind=cards|sealed`.

| param | values | notes |
|---|---|---|
| `games` | comma list, e.g. `pokemon,onepiece`; `all` = every game | Wins over `game`. Unknown names are dropped. If no name is valid, the param counts as absent. |
| `sort` | `relevance` (default), `price_asc`, `price_desc`, `trending`, `newest` | An unknown value means `relevance`. |
| `priceMin`, `priceMax` | USD, number >= 0, inclusive | Applied to the **displayed price**. A value that isn't a number, a negative value, or min > max returns **400** `{"error": "..."}`. |
| `condition` | `all` (default), `ungraded`, `graded` | An unknown value means `all`. |
| `conditions` | comma list of `NM,LP,MP,HP,DMG` | Used with `ungraded`. Unknown codes are dropped. Empty or absent means all five. |
| `grades` | comma list of `GRADER:GRADE`, e.g. `PSA:10,PSA:9.5,CGC:10,BGS:9`. `PSA:7-` means PSA 7 **or lower**. | Used with `graded`. The only graders are PSA, CGC and BGS. |
| `language` | `en` (also `english`), `ja` (also `jp`, `japanese`) | Card language (`cards.language`). An unknown value or absent means every language. Cards only; sealed ignores it. Browse filters on the price index's `language` column (index schema 3); an index built before it falls back to a `cards` subquery until the stale rebuild lands. |

**TAG and other graders are ignored.** An entry like `TAG:10` (or `ACE:9`, or
`PSA:abc`) is dropped. If the param was sent but every entry was dropped, the
selection is empty and no card matches. `grades=TAG:10` returns no results; it
never widens to "any grade". Graded best-pick never considers TAG prices.

A request is **filtered** when any of these is true: `games` is set, `sort` is
not `relevance`, `priceMin` or `priceMax` is set, or `condition` is not `all`.
`conditions` and `grades` only matter together with their `condition`.
Unfiltered requests take the old code path unchanged.

## Displayed price

Every result (filtered or not, cards and sealed) has:

```json
"displayPrice": {
  "amountUsd": 123.45,
  "label": "NEAR MINT" | "LIGHTLY PLAYED" | "MODERATELY PLAYED" | "HEAVILY PLAYED" | "DAMAGED" | "PSA 10" | "MARKET PRICE",
  "kind": "raw" | "graded",
  "condition": "NM" | "LP" | "MP" | "HP" | "DMG" | null,
  "grader": "PSA" | "CGC" | "BGS" | null,
  "grade": "10" | "9.5" | ... | null
} | null
```

It is always USD. A price that can't be converted with the cached FX rate is
treated as missing; yen is never returned.

- **`condition=all`**: the card's existing `pricing` summary, which is the
  tile's main price (TCGCSV main lane, else Scrydex default raw, with the
  phantom guard and FX conversion). It is read live when the main price is
  neither filtered nor sorted on. With a price range or price sort, the same
  summary is read from the stored index, as of the last build. The label is
  `NEAR MINT` (or `pricing.condition` when the summary stamps one). The value is
  `null` when the card has no price, and such cards are still listed.
  Known limit: a card with no NM price already falls back to its nearest
  condition in today's main price, and is still labeled `NEAR MINT`.
- **`condition=ungraded`**: among the selected conditions, the best one available,
  in the order NM > LP > MP > HP > DMG. Prices come from the card page's Price
  Trend raw rows for the default printing, including the TCGCSV NM overlay and
  its out-of-scale drop. A card with no price for any selected condition is
  **excluded**.
- **`condition=graded`**: among the selected grader:grade pairs (or any
  PSA/CGC/BGS numeric grade when `grades` is empty), the best one available.
  Order is grade descending, then PSA > CGC > BGS. Prices are the Price Trend
  graded rows' current snapshot price for the base printing. A card with no
  price for any selected pair is **excluded**.
- **`kind=sealed`**: the TCGCSV market price, labeled `MARKET PRICE`, with
  `kind: "raw"` and null `condition`, `grader` and `grade`.

Each card appears once, with its best matching price. `priceMin`/`priceMax`
and the price sorts use that displayed price. With `condition=all`, a price
range drops unpriced cards.

## Sorts

Every sort is stable, so ties keep the relevance order.

- `relevance`: typed queries use today's search order. An empty-query browse
  orders by displayed price, highest first.
- `price_asc` / `price_desc`: by displayed price. Unpriced cards (only possible
  with `condition=all`) always go last.
- `trending`: 30-day % price change, biggest rise first, then falls. This is the
  data behind the Market tab's `cardsRising`: the Market Analytics job writes
  every single's 30-day move to `market_card_trends`, using the same guardrails
  (same source and printing at both ends, `price_quality` gated, at least $5 at
  both ends, Japanese cards only on the TCGCSV lane, collectible filter). Cards
  with no figure sort after the ones that have one.
- `newest`: expansion release date (`cards.set_release_date`) descending, then
  the relevance order.

## Query modes

- **Typed query** (`q` has name text): the usual search produces a bounded
  candidate pool (at most 900 cards per game). The filtered path keeps the whole
  scored pool, then picks, filters, sorts and pages it, and fully loads only the
  page. With several games, the per-game pools are merged round-robin, the same
  way `game=all` already does.
- **Empty query** (or one that is only `rarity:`): when the request is filtered,
  this becomes a **browse** of the whole catalog for the selected games, paged
  in SQL off the stored price index. `rarityBucket` and `rarity:` still apply.
  Other structured clauses (`set:`, `number:`) are ignored in browse. Unfiltered
  empty queries still return `[]` as before.
  If the price index has never been built, browse returns
  `{"results": [], "hasMore": false, "priceIndexPending": true}` and starts a
  build in the background.
- **`kind=sealed`**: name and set token match, plus price range and sort
  (`price_asc`, `price_desc`, `newest`; `trending` keeps the default order).
  The condition params are ignored.

Paging stays the same as before: `offset`/`limit` with `hasMore` (the server
fetches one extra row). It stays correct under filters because filtering
happens before paging. A typed-query response can still include `correctedQuery`.

## Stored price index

Browsing by a per-condition or per-grade price can't parse every snapshot blob
on each request. On the local 40k-card DB that took about 5 s cold. So the
facets are stored in a narrow table:

- Tables: `card_search_prices_a` / `card_search_prices_b`, plus the pointer row
  `card_search_price_runs`. A build rebuilds the idle table, indexes it, runs
  `ANALYZE` on it, then flips the pointer. Readers never see a half-built table,
  and no index is ever built on the live one. Writes are committed in chunks of
  500 cards, so the write lock is only held briefly.
- Rows: one `main` row per non-sealed card (NULL amount when unpriced), one
  `raw` row per condition, and one `graded` row per PSA/CGC/BGS numeric grade.
  On the local DB that's 44,113 cards and 332,352 rows, built in 7.8 s.
- The build is **never run at startup**. It runs on:
  1. the ops prewarm hook (`refresh_market_signals`), after price_lows and
     Market Analytics;
  2. a rate-limited background kick (at most every 15 min, checked at most
     every 60 s) when a filtered search sees that the stored version differs
     from the current one.

  The version is the Top Trends token (newest price date + pricing sync
  generation), plus the FX snapshot time, the main-lane source flag and the
  schema version.
- Typed queries read facets from the index by card id (primary-key lookups).
  Before the first build they compute facets live for the bounded pool.

Graded facets use the snapshot price. They do **not** apply the card page's
"cached recent-sales average" overlay, which is a per-(card, grade) cache read
that doesn't fit a catalog-wide index. If cached eBay comps exist for a grade,
the card page can show a slightly different figure for that grade.

Junk graded prices are dropped before they become facets, by the same guard the
card page's Price Trend graded rows and "Worth grading?" use
(`price_quality.graded_price_guard`): an all-nines placeholder (`99999`,
`999999`, `99999.99`, ...), or a grade priced at $10k or more and over 100x the
highest other grade of the same printing (at least two other grades priced).
Added 2026-11-25 after np-37 Kyogre ex PSA 10 at $999,999 topped the PSA 10
price-high-to-low browse on staging; schema version 2 forces the rebuild.
