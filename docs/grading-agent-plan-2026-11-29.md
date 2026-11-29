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
  "outcomes": [{ "grade": "10", "priceUsd": 3500.0, "netUsd": 2300.0 }, ...],   // best grader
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
  (`card_price_trends(mode=graded)`, same rows as the card page; half grades ignored; outcomes 10/9/8/7).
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
