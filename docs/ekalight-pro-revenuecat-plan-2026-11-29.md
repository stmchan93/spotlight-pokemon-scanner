# Ekalight Pro (RevenueCat) — plan

Status: approved by owner 2026-11-29. Building. Prices: owner decides with a partner later — the app shows
whatever the store/RevenueCat offering returns; NOTHING is hard-coded. Research:
docs/monetization-niche-research-2026-11-29.md, docs/grading-agent-willingness-to-pay-2026-11-29.md.
Prior integration to revive: commit 7dad15b2 (react-native-purchases behind useIsPremium; lazy-required +
guarded so OTA'd JS on a binary without the native module never crashes), removed in 985c7809.

## Free vs Pro (2026-12-26, replaces the table below)
| | Free | Pro | Enforced by |
|---|---|---|---|
| "Worth grading?" card checks | 3 a month (re-opening a card is free) | no limit; never uses chat questions | `PRO_FREE_GRADING_CHECKS_PER_MONTH` |
| Grade my collection (button back on Collection) | top 3 rows | up to 1,000 cards | `PRO_FREE_GRADING_PLAN_ROWS` |
| Compare graders, Best Value Grader | PSA | all graders | |
| Binder scans (one page photo = one scan; blank pages, failed uploads and chat photos don't count) | 3 a month | no monthly limit | `PRO_FREE_BINDER_SCANS_PER_MONTH` |
| AI-read chat photos | 1 a day | 50 a month, own $5/day cap | `PRO_FREE_PHOTOS_PER_DAY`, `PRO_PHOTOS_PER_MONTH`, `PHOTO_AI_PRO_DAILY_CAP_USD` |
| Ask Ekalight | 3 a day | 100 a day; own cost caps: $2 a person, $25 all Pro, per day | `PRO_FREE_CHAT_PER_DAY`, `ASSISTANT_PRO_DAILY_LIMIT`, `ASSISTANT_PRO_USER_DAILY_SPEND_CAP_USD`, `ASSISTANT_PRO_DAILY_SPEND_CAP_USD` |
| Price alerts | 3 cards | no limit | `PRO_FREE_PRICE_ALERT_CARDS` |
| eBay deal alerts | no | yes | |

Prices: $6.99/mo, $39.99/yr, no free trial. The trial and lifetime were dropped 2026-12-26 (the code still supports both).
Always free: single-card scanning, deal %, collection, prices, search, export, marketplace links.

## Free vs Pro (original, 2026-11-29)
| | Free | Pro |
|---|---|---|
| Scanning, collection, prices, Recent Sales, export | unlimited | unlimited |
| Market Analytics | yes | yes |
| Watchlist (targets, chart, distance) | yes | yes |
| Price alerts (market crosses target; push) | **3 cards** | unlimited |
| eBay listing alerts (deal radar listing checks) | no | yes |
| "Should I grade this?" (one card) | yes, PSA verdict | + Compare graders, Best Value Grader |
| Grade my collection | top 3 GRADE rows; rest blurred with count + total | full plan (≤1,000 cards) |
| Ask Ekalight | **3 questions / day** | unlimited (fair-use ceiling, server config) |

Never paywall scanning or the user's own collection. Free users always get the single-card answer.

## Paywall moments (contextual only)
1. Grade my collection: "Unlock N more cards · about +$X" under the 3 free rows.
2. Setting a target on a 4th watched card (alert-enabled).
3. Turning on eBay listing alerts.
4. Chat daily limit (existing `assistant_limit_hit`).
5. Compare graders / Best Value Grader.
6. Settings → Ekalight Pro.

## Rollout safety
- Server flag `pro_paywall_enabled` (runtime setting, default OFF). OFF = today's behaviour for everyone (no
  limits, no paywall) — so production keeps working until the store build with RevenueCat ships and the
  owner flips it. ON = limits enforced for non-Pro users and paywall moments shown.
- Entitlement source of truth = backend (RevenueCat webhook → `pro_entitlements`), mirrored to the app;
  the app also trusts RevenueCat's CustomerInfo for instant unlock right after purchase.
- No key / no native module → app treats the user as free when the flag is ON and shows "Pro isn't
  available in this build"; NEVER grants Pro for free (old App Store blocker).
- Sign-in required before purchase; RevenueCat appUserID = Supabase user id; guests see "Sign in to
  subscribe".

### Who the switch limits (2026-12-26)
With the switch ON, limits and the paywall apply only to owners whose app can really buy: testers, plus owners
whose app sent `X-Purchases-Available: 1` on `GET /me/entitlements` or `/refresh` (native module + real store key).
The server remembers them in `pro_purchase_capable_owners` (one row per owner, kept until account deletion), so
the hourly alerts job and the deal scan know too. Everyone else (Android until its key is set, older builds,
unknown) keeps today's limits and is not Pro; an owner who is already Pro gets Pro limits on any device.
Guests are never paywalled and never recorded: they keep the guest limits (1 chat a day) with the sign-in
prompt. An owner with a capable iPhone is limited on their Android phone too. Switch OFF = nobody but testers.

## Contract
- `GET /api/v1/me/entitlements` → `{ "pro": bool, "source": "revenuecat"|"grant"|null, "expiresAt": iso|null,
  "paywallEnabled": bool, "limits": { "chatPerDay": 3, "priceAlertCards": 3, "gradingPlanFreeRows": 3 },
  "usage": { "chatToday": n, "priceAlertCards": n } }` (signed-in; guests get pro false, paywallEnabled flag).
- `POST /api/v1/webhooks/revenuecat` — Authorization header must equal the configured secret
  (`REVENUECAT_WEBHOOK_AUTH`, secrets file, never in repo). Handles INITIAL_PURCHASE, RENEWAL,
  PRODUCT_CHANGE, CANCELLATION (keeps until expiry), EXPIRATION, BILLING_ISSUE, UNCANCELLATION,
  TRANSFER, SUBSCRIBER_ALIAS; idempotent on event id; stores per user: entitlement `pro`, expires_at,
  store, product_id, period_type (trial/normal), last_event_at.
- Optional server re-check: `REVENUECAT_SECRET_API_KEY` to GET subscriber on demand (only if webhook missed).
- Enforcement when `pro_paywall_enabled` and not Pro:
  - chat: daily question cap 3 (existing per-user limit config) → existing limit-hit response + `paywall: true`.
  - price alerts: market target alerts + price-move pushes only for the user's first 3 alert-enabled watched
    cards (oldest first); watch rows beyond carry `alertsLocked: true`.
  - eBay listing checks: deal scan only scans cards watched by Pro users.
  - collection grading plan: GRADE group truncated to 3 rows + `locked: { count, expectedProfitUsd }`.
  - card grading plan: `graders` limited to the verdict grader + `gradersLocked: true`; prefer=best → treated
    as psa + `preferLocked: true`.
- Admin: `POST /api/v1/admin/pro-grant {userId, days|null}` (ops token) for comps/testers; runtime setting
  toggle for `pro_paywall_enabled`.

## App
- `react-native-purchases` + optional `react-native-purchases-ui` NOT required (own paywall screen).
- `EXPO_PUBLIC_REVENUECAT_IOS_KEY` / `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` per env (eas.json + .env.*),
  lazy-required module, configure after sign-in with appUserID = user id; logOut on sign-out.
- `useProEntitlement()` = server entitlement ∪ RevenueCat CustomerInfo `pro`; refetch on purchase/restore/
  foreground.
- Paywall screen (slide-up, X): benefits list (the Pro column), packages from the current offering
  (monthly/annual, trial text from the store), Restore purchases, Terms + Privacy links (ekalight.com),
  "Sign in to subscribe" for guests.
- Analytics: paywall_viewed {source}, purchase_started {package}, purchase_completed {package, trial},
  purchase_failed {reason}, purchase_restored, pro_gate_hit {gate}.

## Owner setup (outside code)
Apple: Paid Apps agreement + banking/tax; subscription group "Ekalight Pro" with monthly + annual products
(IDs e.g. `ekalight_pro_monthly`, `ekalight_pro_annual`); intro offer (trial) if wanted; In-App Purchase key
(.p8, Key ID, Issuer ID) → RevenueCat. Google: payments profile; subscriptions with base plans; service
account JSON with Play Console access → RevenueCat; license tester. RevenueCat: project, iOS + Android apps,
entitlement `pro`, offering `default` with the two packages, public SDK keys, webhook URL
`https://api.ekalight.com/api/v1/webhooks/revenuecat` (+ staging) with an auth header secret.
Legal: Terms + Privacy URLs on ekalight.com.
Ship: one native store build (iOS + Android) — OTA can't add the native module.
Backend secrets (TODO owner; per box, in `backend/.env.staging.secrets` / `backend/.env.production.secrets`,
NEVER in the repo or the plain `.env.*` files — see `backend/.env.secrets.example`):
- TODO `REVENUECAT_WEBHOOK_AUTH` = the exact Authorization header value typed into that environment's
  RevenueCat webhook (e.g. `Bearer <python3 -c "import secrets; print(secrets.token_urlsafe(32))">`), a
  DIFFERENT value per env. Unset → the webhook answers 503 and stores nothing.
- TODO (optional) `REVENUECAT_SECRET_API_KEY` = RevenueCat secret API key (v1) for the missed-webhook
  re-check. Unset → no network call ever.
- `SPOTLIGHT_OPS_REFRESH_TOKEN` must already be set on the box: the pro-grant / pro-paywall routes refuse
  (401) when it is missing.
- Then deploy (staging first), then `POST /api/v1/admin/pro-paywall?token=… {"enabled": true}` only when
  the RevenueCat store build is live. Production flip = explicit owner approval, like any prod change.

## Pro exports (owner, 2026-11-29) — build AFTER the RevenueCat work lands
Plain CSV export stays FREE (research: export locks are the most-resented paywall). Pro adds:
1. **Insurance report (PDF)**: every card with photo, set/number, condition or grade, current value,
   date added, collection total, report date; formatted for insurers (owner-kept itemized inventory).
2. **Formats for other tools**: TCGplayer bulk-listing CSV and eBay bulk-listing file (columns per each
   marketplace's current template), from the whole collection or a filter/binder.
Paywall moment: Settings → Export → the two Pro rows open the paywall for free users.

## Backend as built (2026-11-29)
Module: `backend/pro_entitlements.py` (schema, `is_pro(conn, owner)`, `paywall_enabled(conn)`, `gated(conn,
owner)`, webhook, grant, re-check, HTTP routes). Wired in `server.py`, `mcp_server/assistant/{config,service}.py`,
`market_alerts.py`, `watch_targets.py`. Tests: `backend/tests/test_pro_entitlements.py` + ProPaywall* classes in
`test_mcp_assistant.py`, `test_market_alerts.py`, `test_watch_targets.py`, `test_watch_wiring.py`,
`test_grading_plan.py`.

Flag: runtime setting `pro_paywall_enabled` (`{"enabled": bool, "setAt", "note"}`), FAIL-CLOSED to OFF (no row,
missing table, read error = off). OFF = every code path below is skipped; responses gain only
`alertsLocked: false` on watch rows. Toggle: `POST /api/v1/admin/pro-paywall?token=<ops> {"enabled": bool,
"note"?}` → `{enabled, setAt, note}`.

Storage (two tiny tables, `ensure_schema` at startup, no big-table index; both in account deletion):
- `pro_entitlements` PK (owner_user_id, source); source `revenuecat` | `grant`; entitlement, active,
  expires_at (null = no expiry), store, product_id, period_type (`trial`/`intro`/`normal`/… lowercased from
  RevenueCat), environment (`sandbox`/`production`), last_event_type/id/at, note, updated_at.
- `revenuecat_webhook_events` PK event_id (idempotency), type, app_user_id, event_at, environment, outcome.
Pro = any active row not past expires_at. RevenueCat and grant rows are independent (an EXPIRATION never
removes a comp grant).

Endpoints:
- `GET /api/v1/me/entitlements` (no auth header or anonymous session = guest; bad token = 401) →
  `{"pro": bool, "source": "revenuecat"|"grant"|null, "expiresAt": "2026-12-29T12:00:00Z"|null,
  "paywallEnabled": bool, "limits": {"chatPerDay": 3, "priceAlertCards": 3, "gradingPlanFreeRows": 3},
  "usage": {"chatToday": n, "priceAlertCards": n}}`. `limits` are always the FREE tier's (env
  `ASSISTANT_DAILY_LIMIT`, `PRO_FREE_PRICE_ALERT_CARDS`, `PRO_FREE_GRADING_PLAN_ROWS`); a guest gets
  `chatPerDay` = `ASSISTANT_GUEST_DAILY_LIMIT` (1) and is never `pro`. `usage.priceAlertCards` = watches with
  a target; `chatToday` = today's (UTC) assistant questions.
- `POST /api/v1/me/entitlements/refresh` (signed-in; ADDITIVE, not in the original contract) → the same
  payload + `checked: bool` + `reason?` (`not_configured` | `throttled` | `unavailable` | `guest`). Asks
  RevenueCat `GET /v1/subscribers/{userId}` only when `REVENUECAT_SECRET_API_KEY` is set, at most once per user
  per 60 s, 6 s timeout. Optional for the app (e.g. after purchase/restore if the webhook is slow).
- `POST /api/v1/webhooks/revenuecat`: `Authorization` must equal `REVENUECAT_WEBHOOK_AUTH` (constant-time);
  unset → 503, mismatch → 401. Always 200 for an accepted event: `{"ok": true, "duplicate": bool, "eventId",
  "outcome"?}`. INITIAL_PURCHASE/RENEWAL/PRODUCT_CHANGE/UNCANCELLATION → active until `expiration_at_ms`;
  CANCELLATION → stays active until expiry, except a refund (`cancel_reason` CUSTOMER_SUPPORT): outcome
  `refund_recheck`, then a background re-read of the subscriber decides what they still own (3 tries; if RevenueCat
  can't be asked, only the refunded purchase ends); REFUND_REVERSED → active again if `expiration_at_ms` is in the
  future; BILLING_ISSUE → active until max(expiration, grace period);
  EXPIRATION → inactive; TRANSFER → row copied from `transferred_from` to `transferred_to` (anonymous RC ids
  skipped) unless the target already has live access that lasts as long or longer, source deactivated; SUBSCRIBER_ALIAS → logged only (appUserID is always the Supabase id). Events
  for another entitlement, `$RCAnonymousID:` users, unknown types (incl. TEST) are logged, not applied. An
  event older than the row's last applied event is logged as `stale` and not applied. Sandbox and production
  events are both honoured (TestFlight/App Review buy in sandbox); `environment` is stored.
- `POST /api/v1/admin/pro-grant?token=<ops> {"userId", "days": number|null, "note"?, "revoke"?: true}` →
  `{"userId", "pro", "source", "expiresAt"}`.
- Both admin routes are ops-token gated and FAIL CLOSED (no `SPOTLIGHT_OPS_REFRESH_TOKEN` on the box = 401),
  unlike the older toggles.

Enforcement (only when the flag is ON and the caller is not Pro):
- Chat: free signed-in cap = `ASSISTANT_DAILY_LIMIT` (3), guests `ASSISTANT_GUEST_DAILY_LIMIT` (1). Limit hit →
  existing `429 {"error": "daily_limit", "usage": {...}}` + `"paywall": true`. `ASSISTANT_UNLIMITED_ALL`
  (staging) does NOT lift the free cap while the flag is on (so staging can test the paywall);
  `ASSISTANT_UNLIMITED_USER_IDS` still does. Pro: fair-use ceiling `ASSISTANT_PRO_DAILY_LIMIT` (default 100,
  ≤0 = none); hitting it is a plain 429 without `paywall`. Flag OFF: limits exactly as before.
- Price alerts: "alert-enabled watch" = a watch row with a target. A free owner's first 3 such watches
  (oldest `card_favorites.created_at`, then card id/printing) keep market target alerts and watch price-move
  pushes; the rest get none. Owned-card price moves, milestones and the monthly summary are never gated.
  Every watchlist row now carries `alertsLocked: bool` (applied after the cache): true for a targeted watch
  outside the first 3, and for an untargeted watch once the 3 are used (setting a target there = paywall).
- eBay listing alerts: the deal scan only scans Pro owners' watches (summary `proOnlyOwnersSkipped`); pending
  listing deal pushes are held for free owners.
- Collection grading plan (sync `POST /api/v1/collection/grading-plan`, job start `POST …/jobs`, poll
  `GET …/jobs/{id}`, partial and final plans alike): `groups.grade` cut to 3 rows + `locked: {"count": n,
  "expectedProfitUsd": x}` (sum of the hidden rows' net at the hoped grade; `null` when nothing hidden).
  `summary`, `headline`, other groups and `suggestedSubmission` stay whole. `prefer: "best"` is computed as
  psa and the sync/start responses carry `preferLocked: true` (job poll responses do not; the plan's
  `prefer` reads `psa`).
- Card grading plan: `graders` = the verdict grader's row only + `gradersLocked: true`; `prefer=best` → psa
  + `preferLocked: true`. Guests are gated too. `alternative` (the "CGC would net more" line) is kept.

Deviations / open items for the RN side and the owner:
1. Added `POST /api/v1/me/entitlements/refresh` (optional to use).
2. `locked` / `preferLocked` / `gradersLocked` / `alertsLocked` / `paywall` are only present (or true) as
   described; `locked` is present as `null` on a gated plan with ≤3 GRADE rows.
3. `preferLocked` also applies to the COLLECTION plan (contract named it for the card plan only).
4. Free watch price-move pushes now need the watch to be one of the first 3 TARGETED watches — an untargeted
   watch gets no move push while the flag is on (literal reading of "first 3 alert-enabled watched cards").
5. Not gated (outside the contract): the assistant's own grading/collection tools in chat, the smart-search
   per-user cap, the on-demand PDP eBay listings read, and `suggestedSubmission.cardIds` (lists hidden rows'
   card ids).
