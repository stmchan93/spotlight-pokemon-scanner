# Watchlist: price targets you can read at a glance

Status: approved by owner 2026-11-28 (all 7 items). Building. Staging first; production needs the
owner's explicit go per deploy (AGENTS.md), and prod OTAs ship from the release branch.

## Plain English
The Watchlist looked like the Collection page: a target was a footnote ("Target $40") and you did the
math yourself. Now every row answers "how close am I to my price?".

## Decisions (owner)
- "Hit" = market price at/under target OR a listing at/under target. Both, labelled separately.
- "Close" = within 10% of the target (price ≤ target × 1.10).
- Alerts must work on staging AND production (deal radar is staging-only today).

## What we build
1. Row = distance to target: a bar from the price when watched → target with a dot at today's
   price; "$6 away · 13%" or "At target"; states far (grey) / close (amber) / hit (green).
2. Momentum: "↓ $4 closer this month" / "↑ $3 further" from the 30-day series. No ETA predictions.
3. Cheapest listing now: when deal radar has a live listing at/under target (or the cheapest one),
   "eBay listing $38" with tap-through. Listing ≤ target counts as a hit ("Listing at target").
4. Grouped list + summary: At target · Close · Watching · No target; header
   "2 at target · 3 close · 12 watching".
5. Row chart carries the target as a horizontal line (with the since-watched baseline).
6. Faster targets: tap the distance to edit; target sheet offers one-tap suggestions
   ("30-day low $41", "10% under market $45"); rows without a target get a "Set a target" prompt.
7. Alerts: push when the MARKET price crosses the target (after the daily price sync) and when a
   LISTING does (deal radar `target_hit`, exists). One alert per crossing, no repeats until the price
   leaves and re-crosses.

## Contract (watchlist entries, GET /api/v1/... favorites payload)
Each entry with a target gains `target`:
```jsonc
"target": {
  "state": "hit" | "close" | "far",        // from the best of market / listing vs target
  "hitBy": "market" | "listing" | null,
  "distanceUsd": 6.0, "distancePct": 13.0, // market price - target (>= 0 means still above); null if no price
  "startPriceUsd": 52.0,                   // price when watched (the bar's left end)
  "momentum30dUsd": -4.0,                  // change in distance over 30d (negative = closer); null if no series
  "suggestions": [{ "kind": "low_30d", "priceUsd": 41.0 }, { "kind": "under_market_10", "priceUsd": 45.0 }],
  "cheapestListing": { "priceUsd": 38.0, "url": "https://www.ebay.com/itm/…", "source": "ebay",
                       "seenAt": "2026-11-28T14:50:00Z" } | null
}
```
Entries with no target still carry `target: { "state": "none", "suggestions": [...] }` so the
"Set a target" prompt can offer one-tap suggestions. Summary counts are computed client-side.
Money in this object is DOLLARS (the existing `targetPriceCents` stays cents).

## Backend as built (2026-11-28)

Files: `backend/watch_targets.py` (new), `backend/server.py` (favorites `target`, post-sync job, ops
route, eBay budget cap), `backend/market_alerts.py` (target pushes in the limiter),
`backend/watch_signals.py` (listing `target_hit`), `backend/.env.production` / `.env.staging`.

Contract notes (decisions the contract left open):
- `distancePct` = `distanceUsd / marketPrice x 100` (share of TODAY's price still to fall), 1 decimal.
- `hitBy`: market wins when both market and listing are at/under target.
- No market price → `state: "far"`, `distanceUsd`/`distancePct` null, `suggestions: []`.
- `startPriceUsd` = the row's since-added baseline (owned rows: the owned copy's), null when unknown.
- `momentum30dUsd` = last − first of the row's full (un-thinned) 30-day series.
- Suggestions round DOWN: $0.25 under $10, $0.50 under $50, $1 under $200, $5 under $1,000, else $10.
- `target: {state:"none", suggestions}` carries no other keys.
- `cheapestListing.priceUsd` is shipping-inclusive (`deal_alerts.total_cents`); live, non-dismissed rows
  only; the Watchlist cache token now includes a deal_alerts fingerprint so new/dismissed/ended
  listings invalidate it.

Alerts:
- MARKET crossing (`watch_targets.run_market_target_alerts`, on the `/api/v1/ops/prewarm-portfolio`
  post-sync hook after Market Analytics; manual: `POST /api/v1/ops/run-target-alerts[?dryRun=1]`).
  Per watch state `above`/`below` in `watch_target_state`. Alert only on `above → below`
  (market ≤ target). Re-arm only when market > target x 1.03 (3% hysteresis). First observation of a
  target (new or changed) records the side without alerting, except that a target set BEFORE today's
  price date reads the previous day's side (so the day it crosses still alerts). Backstop: unique
  (owner, card, printing, target, price_date) in `watch_target_alerts`.
  Stored in `watch_target_alerts`, NOT `deal_alerts` (every deal_alerts reader assumes an eBay
  listing: sweep, re-arm, new-low bar, the Deals band), so these do not appear in
  `GET /api/v1/deal-alerts`; the Watchlist row (`hitBy: "market"`) is the in-app surface.
  Push: market-alerts limiter kind `target_hit` (1 push/user/day, quiet hours, after deals, pending up to
  72h and only while the watch still has that target and is still below). Needs BOTH
  `dealAlertsEnabled` and `targetHitsEnabled`. Push data `{type:"target_hit", url:"/wishlist",
  cardId, targetAlertId, source:"market"}` — no `alertId` (that is a deal_alerts id in the app).
- LISTING at/under target: deal radar now files `deal_alerts.kind = "target_hit"` (it did not before)
  when a validated listing is ≤ target but is not a % deal / new low, while the market is still above
  the target. `discountPct` null, `baselineCents` = the target. Same re-arm/daily cap as deals.
- Gates: env `WATCH_TARGET_ALERTS_ENABLED` (market alerts) and the `watch_deal_radar` runtime setting
  (kill switch for scan AND target alerts).

## Production rollout

Facts found (2026-11-28, from the repo):
- `deploy_to_vm.sh` installs the deal-scan cron (`run_deal_scan_vm_scheduled.sh`, 4x/day at :50 PT
  02/08/14/21) on BOTH environments; nothing env-specific is needed for the cron.
- `watch_deal_radar` FAILS OPEN (absent row = on). Nothing in the repo ever set it off for production,
  `.env.production(.secrets)` already has `SPOTLIGHT_EBAY_BROWSE_ENABLED` + eBay credentials, and
  prod has run main since 2026-11-16 — so **the deal radar may already be scanning on production**.
  Check before anything else (step 1).
- Staging and production use the SAME eBay app (same client id) = one 5,000 calls/day quota, but
  each box's governor counted only itself against 5,000. Now capped per env by
  `SPOTLIGHT_WATCH_EBAY_DAILY_BUDGET_CAP`: production 3500, staging 1000 (min'd with the
  `watch_scan_budget` runtime setting).
- `MARKET_ALERTS_ENABLED=1` is already in both env files (pushes go through that limiter).

Quota math: listing cache freshness is 1h < 6h scan spacing, so every scan of a card is a fresh call:
calls/day ≈ 4 x distinct watched cards + ≤150 dead-listing sweep + item-page checks for alert winners
+ PDP listing opens. Spendable = cap − 300 on-demand reserve: production 3,200 → Amber at 400
distinct watched cards, Red at 600, Cap at 800; staging 700 → Cap at 175. The local DB is a dev copy
(12 watches), so prod's count was not readable here — read it in step 1.

Steps (each needs the owner's explicit go; never set SPOTLIGHT_PROD_CONFIRM anywhere persistent):
1. Read-only checks on the prod box (`spotlight-backend-vm-small`, us-central1-c), from the deployed backend dir
   (deploy_to_vm.sh's `SCRIPT_DIR`; `logs/` and `data/` live there):
   - `crontab -l | grep run_deal_scan_vm_scheduled` and `tail -50 logs/deal_scan.log`
   - `sqlite3 -readonly data/spotlight_scanner.sqlite "SELECT value_json FROM runtime_settings WHERE key='watch_deal_radar'"`
   - `sqlite3 -readonly data/spotlight_scanner.sqlite "SELECT COUNT(DISTINCT card_id), COUNT(*), COUNT(target_price_cents) FROM card_favorites"`
   - `sqlite3 -readonly data/spotlight_scanner.sqlite "SELECT * FROM watch_budget_daily ORDER BY date DESC LIMIT 7"`
   - or `curl -s "http://127.0.0.1:8788/api/v1/ops/ebay-usage?token=$SPOTLIGHT_OPS_REFRESH_TOKEN"`
     (`cost.distinctWatchedCards`, `daily`). If 4 x distinct cards > 3,200, raise the cap (and lower
     staging's) or lower `scansPerCardPerDay` in `watch_scan_budget` before deploying.
2. Deploy staging first (`pnpm backend:deploy:staging`) and confirm on staging: `ops/ebay-usage`
   shows `cost.dailyBudget: 1000`; `POST /api/v1/ops/run-target-alerts?dryRun=1` returns `outcome: ok`.
3. Production deploy from main: `SPOTLIGHT_PROD_CONFIRM=yes pnpm backend:deploy:production` (typed
   per invocation). This ships `WATCH_TARGET_ALERTS_ENABLED=1` and the 3500 cap from `.env.production`.
4. If step 1 found `{"enabled": false}`, turn the radar on (loopback, ops token):
   `curl -s -X POST "http://127.0.0.1:8788/api/v1/admin/watch-deal-radar?token=$SPOTLIGHT_OPS_REFRESH_TOKEN" -H 'Content-Type: application/json' -d '{"enabled":true,"note":"prod rollout"}'`
5. Dry runs on the box: `curl -s -X POST "http://127.0.0.1:8788/api/v1/ops/run-deal-scan?dryRun=1&token=…"`
   (logs `wouldFetch`, writes nothing) and `curl -s -X POST "http://127.0.0.1:8788/api/v1/ops/run-target-alerts?dryRun=1&token=…"`.
   The first real target pass (next TCGCSV 13:05 PT / Scrydex 18:00 PT sync hook) mostly SEEDS state;
   alerts start with the next crossing.
6. Watch for a day: `logs/deal_scan.log` (calls, stage), `watch_target_alerts` event in the backend
   log, `logs/market_alerts.log`.
7. App: the prod app ignores `target` until the RN build ships (prod OTAs come from the release
   branch). Older builds route a `target_hit` push to the Watchlist (unknown type → `url`).

Rollback: `POST /api/v1/admin/watch-deal-radar {"enabled":false}` stops the scan AND target alerts at
once (no deploy); `WATCH_TARGET_ALERTS_ENABLED=0` + redeploy stops only market target alerts.
