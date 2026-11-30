# Grading agent: "Should I grade this?" + "Plan my grading"

Status: approved by owner 2026-11-29. Building v1 (2–3 days). Research:
docs/grading-agent-willingness-to-pay-2026-11-29.md (maybe-pay as a Pro bundle; single-card verdict free).
Builds on docs/grading-analysis-2026-11-24.md (card-page "Worth grading?", PSA only),
backend/grading_analysis.py, backend/collection_grading.py, backend/data/grading_fees.json (5 graders,
as_of 2026-11-21, `tiers` = single-card open tiers, `other_tiers` = minimum/paused).

## Plain English
Everything except the card's physical quality, from our own data, with an AI that turns the numbers into
a decision and reasons. No predicted grades (users distrust them); instead the break-even grade ("needs a
9 or better") and a per-card "check before sending" list.

## Screens (app)
1. Card view "Should I grade this?" (replaces the card page's Worth grading? sheet; free):
   verdict (Grade it at X / Sell raw / Hold / Not worth it) + 2–3 sentence AI reason; "If it comes back…"
   bars per grade (10/9/8/7 net after fee + shipping) at the best grader; Compare graders (grader, tier,
   fee, net at 10 and 9, wait) with the best starred; Market (3-month trend, sales count per grade in 90
   days, raw vs graded gap); Check before sending (2–4 card-specific items, never a grade); buttons
   Add to submission · Ask why? (opens chat with the card loaded).
2. Collection "Plan my grading" (button on the Collection tab): progress line ("Checking 87 cards ·
   5 graders…"), then headline ("Grade 4 cards → about +$640 after fees · ~4 weeks at CGC") +
   Review submission →, then groups GRADE / SELL RAW INSTEAD / HOLD / NOT WORTH IT (collapsed); tap a
   card → its card view. Cached until prices change.
3. Submission list (draft): cards with grader + tier pickers and remove; totals (fees, shipping, expected
   profit if all hit the hoped grade); warnings (mixed graders, bulk tier minimum not met, card value over
   the tier cap, Collectors Club tier, missing graded sales); Copy list; Mark as sent.
   Lives with the Collection: a header pill "Submission · N" shown only while one exists; reachable from
   the plan and from the card view's toast. Sent → cards carry "At PSA · sent <date>". v1 stops at
   "sent" (Enter grades + raw→slab swap next).

## Rules
- Facts come from our data only (prices, fees, sales). The AI writes verdicts and reasons and the
  checklist; it never invents a number or predicts a grade. Each verdict lists the facts it used.
- A grader appears for a card only when we have its graded prices; otherwise it is omitted (not guessed).
- Card's own cost is NOT counted for owned cards (it's already yours): profit at grade g =
  graded_price(g) − fee(tier) − shipping share − raw value you give up (the raw NM price).
- "Owned" toggle on the card view for non-owned cards (buy-to-grade) counts the raw price as a cost too —
  v1 may simply treat every card the same (raw value given up), documented.
- Verdicts: GRADE when best net at break-even-or-better is positive and the break-even grade ≤ 9
  (tunable); SELL RAW when only a 10 pays and the 9 loses meaningfully; HOLD when the graded price trend is
  falling faster than X%/month over the wait; NOT WORTH IT otherwise. The AI may soften/explain but the
  bucket comes from these rules (deterministic, testable).

## Contract
`GET /api/v1/cards/{cardId}/grading-plan?variant=` (public-ish like grading-analysis; uses owner's
collection only to set `owned`):
```jsonc
{ "cardId": "...", "variant": null, "rawPriceUsd": 1120.0, "asOf": "2026-11-29",
  "verdict": { "action": "grade"|"sell_raw"|"hold"|"skip", "grader": "PSA", "tier": "value",
               "headline": "Grade it at PSA", "reason": "2–3 sentences", "breakEvenGrade": "9",
               "source": "ai"|"rules" },
  "outcomes": [{ "grade": "10", "priceUsd": 3500.0, "netUsd": 2300.0 }, ...],   // best grader, every priced whole grade 10..1
  "graders": [{ "grader": "PSA", "tier": "value", "tierLabel": "Value", "feeUsd": 39.99,
                "waitText": "~90–100 business days", "netAt10Usd": 2300.0, "netAt9Usd": 310.0,
                "best": true }],
  "market": { "trend90dPct": 6.0, "salesByGrade90d": { "10": 6, "9": 11 }, "gapRatio10": 4.1 },
  "checklist": ["Back corners (whitening)", "..."],
  "feesAsOf": "2026-11-21" }
```
`POST /api/v1/collection/grading-plan` (signed-in; body `{}`): runs over the caller's raw collection
(cap 150 cards, most valuable first), returns
```jsonc
{ "asOf": "...", "checkedCount": 87, "headline": "Grade 4 cards → about +$640 after fees",
  "groups": { "grade": [Row], "sell_raw": [Row], "hold": [Row], "skip": [Row] },
  "suggestedSubmission": { "grader": "CGC", "tier": "standard", "cardIds": [...], "expectedProfitUsd": 640 } }
// Row: { cardId, variant, name, setName, number, imageUrl, rawPriceUsd, action, grader, tier,
//        breakEvenGrade, netAt10Usd, netAt9Usd, reason (one line) }
```
Cached per (owner, collection fingerprint, price version). One AI call per plan (batch reasons for the
top rows), rules fallback when AI fails/times out.

Submissions (signed-in, owner-scoped):
- `GET /api/v1/grading-submissions` → `{ submissions: [Submission] }` (draft + sent)
- `POST /api/v1/grading-submissions` `{ grader, tier, items:[{cardId, variant}] }` → Submission
- `PATCH /api/v1/grading-submissions/{id}` `{ items?, grader?, tier?, status?: "sent" }`
- `DELETE /api/v1/grading-submissions/{id}`
- Submission: `{ id, status: "draft"|"sent", grader, tier, createdAt, sentAt, items:[{cardId, variant,
  name, imageUrl, rawPriceUsd, grader, tier, feeUsd, expectedNetUsd}], totals:{ feesUsd, shippingUsd,
  expectedProfitUsd }, warnings:[{ kind, message }] }`
  Per-item grader/tier may override the submission's.

## Backend (built 2026-11-29)
Files: `backend/grading_plan.py` (rules, payloads, AI text), `backend/grading_submissions.py` (table + CRUD +
routes), `backend/grading_analysis.py` (multi-grader fee parsing: `parse_grader_fees`, `load_all_fees`,
`tier_fee_usd`, `package_shipping_usd`; the PSA-only `grading-analysis` endpoint is unchanged),
`backend/collection_grading.py` (value-ordered raw singles; chat `plans_for_cards` / `plan_summary`),
`SpotlightScanService.card_grading_plan` / `collection_grading_plan` / `grading_plan_inputs` in `server.py`.
Tests: `backend/tests/test_grading_plan.py`, `backend/tests/test_grading_submissions.py`.

Rules as built (constants at the top of `grading_plan.py`):
- Graders: PSA, CGC, BGS, SGC, TAG — each only where the fee file has it AND the card has USD rows for it
  (`card_price_trends(mode=graded)`, same rows as the card page; half grades ignored). The verdict, tier,
  break-even, HOLD trend and AI facts use only 10/9/8/7; the card's `outcomes` also list every other
  priced whole grade down to 1 (same net formula, same tier) for the app's "How we got this" grade picker.
- Tier per grader: cheapest open tier whose cap covers the declared value (the grader's 10 price, else
  its best priced grade). Open single-card tiers come from `tiers` AND `other_tiers`; tiers with
  `min_cards > 1` (CGC Bulk, TAG Value/Base) are submission-only. CGC Unlimited = $300 + 1% of value.
- Shipping per card: `shipping_usd` inbound + the grader's published 1-4 card return fee (PSA only today).
  Submissions: one package per grader = inbound once + the return fee for that card count.
- profit(g) = price(g) − fee − shipping − raw NM. Every card is treated as owned (raw value given up).
- Break-even: walk down from the best priced grade; it must make money; each lower grade counts while it
  loses at most `max($5, 2% of raw)` ("roughly even"). Lowest such grade.
- `skip` when the best profit < $10 or no break-even; `grade` when break-even ≤ 9; `sell_raw` when
  break-even is 10 (so the 9 loses more than the near-even tolerance, or is unpriced).
- `hold` overrides `grade` when the 90-day trend of the relied-on grade (break-even, else 10) at the best
  grader falls ≥ 5%/month (trend90d/3 ≤ −5). A trend needs ≥ 14 daily points, else it is null.
- Best grader: grade > sell_raw > skip, then higher profit at the hoped grade, then at 10.
- Expected profit ("hoped grade") = the 9 where priced (else the best grade below 10, else the 10).
- suggestedSubmission: over GRADE rows, every grader × tier (incl. bulk): cards that fit the cap with a
  positive profit at the hoped grade; top-k for the k maximising Σprofit − package shipping, k ≥ min_cards.

Contract additions (additive; the documented fields are unchanged):
- Card plan: `currencyCode`, `owned` (true/false; null for guests — never cached across callers),
  `verdict.facts` (plain lines the verdict used), `graders[].shippingUsd`, `graders[].breakEvenGrade`,
  `market.grader`, `checklistSource` ("ai"|"rules"), `pricesAsOf`. `market.salesByGrade90d` counts stored
  sold comps (≤25 per grade) and is omitted when none are stored. 204 = no raw USD price, no grader with
  prices+fees, or no fee file. 404 = unknown card.
- Collection plan: `currencyCode`, `reasonSource`; `suggestedSubmission` also has `tierLabel`, `waitText`,
  `feesUsd`, `shippingUsd`, `hopedGrade` ("9"); it is `null` when nothing pays. Cap 150 raw singles,
  ordered by stored main price. 204 when the fee file is unusable.
- Submission: `updatedAt`, `currencyCode`, `feesAsOf`; items add `tierLabel`, `hopedGrade`;
  `item.expectedNetUsd` = hoped-grade price − raw − fee (shipping is only in totals; null + a
  `missing_graded_sales` warning when that grader has no prices); totals add `cardCount`, `hopedGrade`;
  `totals.expectedProfitUsd` = Σ item nets − shipping (null when no item is priced). Warning kinds:
  `mixed_graders`, `bulk_minimum`, `over_value_cap`, `club_required`, `missing_graded_sales`.
  POST returns 200. A sent submission is frozen (400 on edits); only `status: "sent"` is a valid status
  change; an empty draft can't be sent. Max 200 items, 50 submissions per owner. Other owners' ids → 404.

AI: one Haiku call per card/printing/day (strict JSON `{reason, checklist}`, effort low, 8s timeout) and one
per collection plan (top 12 rows' one-liners, 12s). Rejected when it mentions odds/%/population or a grade
number in the checklist; each piece falls back to rules on its own. Cached like grading-analysis (rules
fallback retried after 10 min). Chat: `worth_grading` adds `plans[]` (card ids) / `plan_summary`
(collection) from the same math, no AI call.

## v1.1 — PSA-first, one clear answer (owner, 2026-11-29)

Problem seen on staging: headline "Grade 11 cards → +$3,515" while the GRADE group listed 23 (headline =
one package, group = every card at its own best grader); Sell raw/Hold were below the fold; showing five
graders up front is too much for casual collectors.

Decisions:
1. **PSA-first by default.** Card verdict and collection plan use PSA unless the caller asks for
   `prefer=best`. If a card has no PSA prices, fall back to the best priced grader and say so.
2. **Alternative hint only when it clearly matters**: another grader beats PSA by ≥25% AND ≥$20 net at the
   hoped grade, or comes back ≥20 business days sooner with net ≥ PSA's. One line, e.g.
   "CGC: +$180 more, back ~6 weeks sooner".
3. **Best-value mode** leans to liquidity: when two graders are within 10% net at the hoped grade, prefer
   the one with more graded sales in 90 days, and say so in a fact.
4. **Full comparison stays, collapsed** behind "Compare graders".
5. **Collection headline = the whole GRADE group** ("23 cards worth grading at PSA · about +$4,900"), and
   the package becomes "Start with: 11 cards at PSA Value → +$3,515 [Review submission →]".
6. **Summary chips** under the headline: Grade 23 · Sell raw 4 · Hold 2 · Skip 120 — tap scrolls to the group.
7. Analytics: grading_compare_opened, grading_alternative_tapped, grading_grader_pref_changed (prefer).

Contract changes (additive):
- `GET /api/v1/cards/{id}/grading-plan?prefer=psa|best` (default psa). New `prefer` echo,
  `verdict.fallbackFromPsa: bool`, `alternative: { grader, tier, tierLabel, waitText, netUsd,
  extraNetUsd, fasterBusinessDays | null, kind: "more"|"faster"|"both" } | null`,
  `graders[].sales90d: int | null`, `graders[].waitBusinessDays: int | null` (upper bound of the range).
- `POST /api/v1/collection/grading-plan` body `{ "prefer": "psa"|"best" }` (default psa). New
  `prefer`, `summary: { gradeCount, sellRawCount, holdCount, skipCount, expectedProfitUsd, grader | null }`
  (expectedProfitUsd = sum of GRADE rows' net at the hoped grade at each row's chosen grader, minus one
  package's shipping per grader used), `headline` describes the whole GRADE group,
  `suggestedSubmission` is the "start with" package (PSA-only in psa mode) — unchanged shape.
  Rows gain `alternativeLine: string | null` (best mode never; psa mode when the hint rule fires).

v1.1 as built (backend, 2026-11-29; `grading_plan.py` constants `ALT_*`, `TIE_BREAK_NET_PCT`):
- `prefer` is case-insensitive; empty/missing = psa; anything else = 400 `{"error": "prefer must be psa or best"}`
  (card query param and collection body). Both payloads echo `prefer`; both caches key on it.
- Alternative (psa mode, PSA priced): compared at PSA's hoped grade (a grader without that grade's price is
  skipped); the alternative's own net must be > 0; waits are tier upper bounds (`waitBusinessDays`); most
  extra net wins. `fasterBusinessDays` is set only when the faster rule fires. Extra field `alternative.line`
  ("CGC: +$180 more, back ~6 weeks sooner"; whole dollars, weeks = business days / 5) = the row's
  `alternativeLine`. Fallback cards (no PSA prices) never get an alternative.
- Fallback: `verdict.fallbackFromPsa` + first fact "No PSA prices for this card yet, so this uses CGC"; the
  fallback grader is picked like best mode (incl. the tie-break).
- `graders[].sales90d` = stored eBay sold comps in 90 days summed over 10/9/8/7 (null when none stored);
  `graders[].best` = the verdict's grader (PSA in psa mode). Tie-break only when the top net at its hoped grade
  is > 0, same bucket, both sales known; fact "PSA over CGC: within 10% on net, more graded sales in 90 days
  (12 vs 4)" (also when liquidity kept the top pick). Collection reads sales lazily (near-ties only).
- `summary.grader` = the one grader every GRADE row uses, else null; the psa headline says "at PSA" only then
  (fallback rows at CGC drop it). `summary.expectedProfitUsd` = Σ(hoped-grade net + that card's shipping) −
  one `package_shipping_usd` per grader. No GRADE rows: old headlines ("Nothing to send…"/"None of your…").
- Chat `worth_grading`: PSA-first; `plans[]` adds `grader_preference`, `fallback_from_psa`, `alternative`,
  `graders[].wait_business_days` (`best_grader` = the verdict's grader); `plan_summary` adds
  `grader_preference`, `grade_group_expected_profit_usd`, `grade_group_grader`, `top_grade[].alternativeLine`.

## Job flow — big binders (2026-11-29)

"Grade my collection" now covers up to 1,000 raw singles (`grading_plan.MAX_COLLECTION_CARDS`). That takes minutes
on staging (~150-250 ms a card, mostly cold disk reads), past the app's 60 s timeout, so the app runs it as a job.

- `POST /api/v1/collection/grading-plan/jobs` body `{ "prefer"? }` → `{ jobId, status: queued|running|done|failed,
  checked, total, plan, queuePosition }` (`error` when failed, always the generic "Grading plan failed. Please try
  again."; `queuePosition` is the 1-based place in line while queued, else null). 400 bad prefer,
  204 unusable fee file, 503 (retryable, Retry-After) when 200 jobs are in memory and none finished.
- `GET /api/v1/collection/grading-plan/jobs/{jobId}` → same shape; 404 for an unknown, expired or other owner's job.
- Same auth as the old route. The old `POST /api/v1/collection/grading-plan` stays (older builds): serves the day
  cache, else runs synchronously. The chat's numbers-only read stays synchronous over the 150 most valuable cards.
- Backend (`backend/grading_plan_jobs.py`): one in-memory job per (owner, prefer, collection fingerprint, UTC day);
  starting again while it is queued or running rejoins it; a plan already in the day cache comes back as a done job.
- One at a time (2026-11-29): only ONE job computes server-wide; the rest wait in a FIFO queue (`queued`,
  `queuePosition`) holding no slot. The runner is released in a `finally`, so a failed or crashed job (or a thread
  that never started) advances the queue. A job still queued after 60 min fails (retry re-queues it). Queued jobs
  count toward the 200-job memory bound.
- The running job checks cards most valuable first in chunks of 20 (~2-3 s each at ~100-150 ms a card). Before each
  chunk it yields to scans: while any scan inference slot is held (`_scan_inference_slots_held() > 0`) it waits 1 s
  and re-checks; then it takes a SPARE heavy-read slot (`_background_heavy_read_slot`, never queues ahead of users)
  and gives it back. A chunk that cannot start within 10 min (scans busy or no spare slot) fails the job. After each chunk the job publishes
  `checked` and a partial plan (same payload, rules lines). At the end: the one AI call for the top 12, then the day
  cache (same key as the old route, so either path serves the other's plan). Ids are `secrets.token_urlsafe`;
  finished jobs expire after 30 min; a crash marks the job failed.
- Per-card reads: raw and graded trend lists share one daily-history + cell read (`history_memo`); numbers unchanged
  (equality test in `backend/tests/test_grading_plan_jobs.py`).
- App: start (or rejoin the job id remembered per account + switch, in memory), poll every 2 s, show
  "Checked X of Y cards" with the rotating lines and the partial plan under them (while queued: "You're in line.
  Your plan starts in a moment.", with "(N plans ahead of you)" when the position is above 1); stop polling on unmount. Failed →
  retry card. Job routes 404 → the old one-shot read; only that read's 404 hides the button.
