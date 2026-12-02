# Free vs Pro — whole-app audit (2026-11-29)

Builds on the owner's 11/29 decision (one "Ekalight Pro", `docs/ekalight-pro-revenuecat-plan-2026-11-29.md`)
and `docs/monetization-niche-research-2026-11-29.md`. Inputs: a full feature inventory, PostHog usage
(prod, founder cohort excluded), and per-feature cost to serve. Read-only research; nothing changed.

## The three facts that decide most of it

1. **Scanning is the product.** 57% of 30-day actives scan (median 21 scans/mo, 21% do 100+). Users who
   scan in week 1 return in week 4 at **24% vs 3%**; collection adds 29% vs 9%; card pages 28% vs 6%.
   The top 10% of users do 64% of all scans. A Collectr-style 35-scan cap would bind ~40% of scanners —
   and it is Collectr's #1 one-star complaint.
2. **Almost nothing costs money per use.** Prices, charts, collection, market analytics and alerts are
   SQLite reads; Scrydex is a flat plan (~$200/mo). Real per-use cost: Ask Ekalight ≈ **$1 per 1,000
   questions** (measured, Haiku 5.5). eBay deal checks are $0 but quota-capped (~800 distinct watched
   cards in prod). Scanning costs CPU capacity, not dollars.
3. **No prod usage data for the planned Pro features.** Prod (1.3.3) ships no AI: chat, grading, export
   and paywall have zero outside usage. Pro pricing/limits are informed guesses until a store build ships.

## Never paywall (acquisition, retention, or "hygiene")

| Feature | Why free |
|---|---|
| Scanning: single, binder 9-up, slab/raw, all games/languages | The retention engine; a cap is the most-hated move in the category |
| Scan tray, % of market / TOTAL, ADD ALL | Part of the scan loop; used at shows |
| Collection: all collections, chart + ranges, filters, cost basis, since-added | Daily-use core; chart is never hidden (owner rule) |
| CSV export | Research: holding data hostage turns 5★ to 1★ |
| Card page: prices, Price Trend, charts, conditions/grades, EN/JP | "What's it worth" is table stakes; nobody pays for it |
| Recent sales, Lowest listed | Low use (6%), trust feature; keep free (owner: don't lead with it) |
| Marketplace links | Affiliate revenue lever — more clicks = more money |
| Search, filters, browse, sets, sealed, Master Set | Discovery + collection completion |
| Watchlist (watching cards), since-watched trend | Feeds the alert upsell; don't gate the list itself |
| Market Analytics tab | 4% use; free per plan |
| Single-card "Worth grading?" (PSA) | Hook for the Pro grading planner |
| Social, Events, shows, vendor lists, saved shows | Network/acquisition (show attendees) |
| Owned-card price-move pushes, monthly summary, milestones | Bring people back; cost ~$0 |

## Pro — already decided (keep)

| Pro | Free tier | Notes |
|---|---|---|
| Price/target alerts | 3 cards | Value is monitoring many cards (research) |
| eBay listing / deal alerts | — (Pro only) | Also protects the eBay quota |
| Ask Ekalight | 3/day (guest 1) | Only real per-use cost; Pro fair-use 100/day |
| Grade my collection | top 3 rows | Biggest open gap in the market (PSA fee/backlog changes) |
| Compare graders + Best Value Grader | PSA only | |

## Add to Pro (recommended)

| Candidate | Why | Status |
|---|---|---|
| **Insurance / collection PDF** + TCGplayer / eBay bulk-listing exports | Seller/owner money tools people pay for; CSV stays free | Planned, not built |
| **"Use with AI" (Claude MCP connector) — higher quota** | Power-user feature; a `free` plan quota hook already exists (500/day) | Staging-only; tie `SPOTLIGHT_MCP_PLAN_QUOTAS` to Pro |
| **Vendor pro tools**: tiered buy/sell %, Bought log, later P&L / tax export | Sellers pay for money tools | **Decide after vendor interviews** (research); keep basic % of market free |

## Keep free but capped (cost guards, not upsells)

| Feature | Cap |
|---|---|
| Who's That Pokémon | Add a daily cap (e.g. 3/day) and move it to Haiku 5.5 — today it has **no per-user cap** |
| Smart / natural-language search | Keep the 100/day server cap; owner: not a Pro feature |
| Binder pages | Existing 40-page storage cap; size the VM for shows |

## Must fix before Pro launches

1. **Chat spend cap is global** (`ASSISTANT_DAILY_SPEND_CAP_USD=5`): a few heavy Pro users can make chat
   return "busy" for everyone. Make it per-user or raise it.
2. **Pro leaks**: the assistant's `worth_grading` / `grading_upside` tools and `suggestedSubmission.cardIds`
   expose gated grading results; the legacy `/grading-analysis` endpoint is ungated for non-PSA.
3. **Instrument** what can't be measured yet: alerts received, chart interactions, multiple collections,
   search filters, likes/follows.
4. Require **sign-in before purchase** (guest MAU / identity issues).
5. A **native store build** (RevenueCat) is required; staging is on 0.1.7 iOS, Android 0.1.7 not built.

## Open decisions (owner)

- Prices: not decided. Category ceiling from reviews is $4.99–7.99/mo; monthly-only with no annual or
  lifetime option is a recurring complaint.
- Whether vendor tools become Pro or a separate vendor tier (after interviews).
