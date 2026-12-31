# Grading Gems: build plan (2026-12-29)

Status: SWITCHED OFF everywhere (owner, 2026-12-30). The first version is built and tested; EXPO_PUBLIC_CARDS_TO_CHECK=1 (app) and GRADING_CANDIDATES_ENABLED=1 (server) bring it back. The false-price filter stays on. Earlier status: BUILDING the first version (owner said go, 2026-12-30): phases 1 and 2, staging only. Centering comes next. Owner answers 2026-12-30: no cards = "scan more", never $0; one card = no dollar total; replace the free top 3 with 3 checks in new versions; measure for two weeks.
Visual direction: ~/Downloads/ekalight-grading-flow/flow-overview.png (2026-12-30, real app components with sample data). It replaces the look of the first mockup, which only shows the flow: https://claude.ai/artifact/PjoGwP2ub6RGwDWtgCQs2T

## 1. Plain English

**Collecting is the habit. Finding out which cards to grade is the reason to pay.**

1. You add cards the way you do today.
2. Ekalight tells you some of them could be worth more graded.
3. You check one. The app does the math: fees, shipping, a PSA 9, a PSA 10.
4. If it only pays at a 10, the app helps you see whether yours could be one.
5. Three checks a month are free. Pro checks everything and ranks your best cards to send.

### What we learned from live collections (read-only count, 2026-12-29)

250 collections with raw cards; half have 19 cards or fewer. "Gem" = still makes money at a PSA 9, using the strict filter in section 4.

| | 1 or more | 4 or more |
|---|---|---|
| Gems | 29% | 13% |
| Cards that only pay at a 10 | 76% | 46% |
| Any card worth checking (also counts cards with few sales) | 85% | 54% |

- So the paywall sits on the **4th check**, not the 4th gem. 54% is the most it could reach, not a forecast.
- Gems grow with the collection: 6% of collections with 1-9 cards have one, 31% with 10-49, 53% with 50-199.
- 216 of 614 "worth grading" results failed the strict filter. Some are clearly wrong (a $0.14 Sudowoodo with a $1,874 grade).

## 2. Have vs. need

| Piece | Have | Need |
|---|---|---|
| Grading math, fees, verdicts | Yes | A filter for false gems |
| "Should I grade this?" on a card | Yes | The reveal, the condition question |
| 3 free checks a month, paywall, Pro | Yes | New paywall moments and wording |
| "Grade my collection" plan | Yes | Becomes the Pro "Best cards to send" screen |
| List of cards to check | No | New, fast enough to load with the collection |
| Card finding and flattening in photos | Yes (binder and chat photos) | Border measurement |
| Centering | No | Offline test first, then the feature |
| Corners and edges | No | Offline test first, then the feature |
| Surface scratches | No | Not planned. A normal photo often misses them |
| Submissions | Server side exists | Tracker and grade day screens |

## 3. UX rules (every agent follows these)

1. **Never leak the answer.** Before a check, neither the screen nor the server response says which cards are gems, what they would make, or why they are listed.
2. **Positive tone.** Header: "9 cards could be worth more graded. Let's find your best ones." The owner rejected "most won't be worth it".
3. **List order is raw price, high to low.** One good card is pinned as "Try this one first". No PSA 10 price before the check.
4. **Say "could".** Dollar totals use a PSA 9 after fees. A PSA 10 result always sits beside the PSA 9 result.
5. **Skipping is a win.** "Keep it raw. You saved $88."
6. **Few sales = no exact profit.** Say "Could be worth it".
7. **Give a number we can back up, never a predicted grade.** The owner wants a number (2026-12-30). Show "Best possible grade from centering: PSA 8", worked out from the measured borders and the grader's published limits. Never "Your card is a PSA 8". Near a limit, show "PSA 9 or 10".
8. **Never block** scanning, raw prices or the collection.
9. **Quiet by default.** At most one gem tag per scan session and one gem push a week. A dismissed card stays quiet unless its result changes.
10. **Existing owner rules still apply:** the chart always shows, the tab bar is unchanged, scans default to raw, USD only, one chip per scan row, slide-up screens close with X and side screens use a back arrow, no leftover on/off flags for permanent UI.

### Paywall moments (owner discussion, 2026-12-30)

- The first tap on the collection button opens the list, not the paywall. A "See every answer now · Pro" row sits at the top for people ready to pay.
- The full paywall opens on the Pro row, on the 4th check, and on ranking the best cards. Headline uses their own numbers: "You've avoided $176 in grading costs". With nothing avoided yet: "Is your next card worth grading?"
- Never on app open, after a normal scan, or after a failed check. "Maybe later" returns to the same place. No countdowns or fake discounts.
- Track Pro-row taps before the first free check. A high rate is the signal to test an earlier paywall.
- **Lead with dollars (owner, 2026-12-30: "they need to know how much $").** The entry point is today's outlined button: "Make up to $6,379 more by grading". **No PSA 9 or 10 on the button, list header or paywall headline (owner: too confusing).** List header: "You could make up to $6,379 more by grading these cards", then "If they all get top grades. 2 are your best bets." A best bet is a solid gem; never say which cards they are before a check. Grade numbers start on the card's own result. This replaces the older "5 cards to check" wording and the headline table below.
- Totals use only prices with enough sales that pass the false-gem filter, after fees and shipping. Always say "up to", and keep the "top grades" line under the list total. No per-card dollar amount before a check.
- After a find, the header becomes money found: "+$68 found so far".
- API: the candidates response also needs `totalAt10Usd`, `totalAt9Usd` and `paysAt9Count` as collection totals. The leak test must still pass; with only one candidate a total reveals that card, so show the count wording instead.

### What the collection card says

| Collection | Message |
|---|---|
| Nothing to check, under 50 cards | "Scan more to find gems." |
| Something to check, no solid gem | "5 cards worth checking" |
| Two or more solid gems | "About +$203 in hidden gems" |
| Everything checked | "All caught up. We'll tell you if that changes." |

The dollar version reveals that gems exist, not which ones.

## 4. Free vs. Pro

| | Free | Pro |
|---|---|---|
| See which cards to check | All | All |
| Full ROI answer | 3 a month (reopening is free) | Unlimited |
| Photo centering check | 1 free try, then Pro **DECIDE** | Unlimited, with a fair-use cap |
| Best cards to send, ranked | No | Yes |
| Compare graders | PSA only | All |
| Submission tracking | 1 open submission **DECIDE** | Unlimited |

The current free "top 3 rows" of Grade my collection gives away the same answers. New app versions send free users to the list instead. **The server keeps the old behavior for older app versions.**

### False gem filter, first version
A result is only a **solid gem** when all are true: PSA prices, raw price $5 or more, PSA 9 no more than 25 times the raw price, enough sales, and the existing "grade" verdict. Anything that fails becomes "Could be worth it" with no exact profit. Some cheap vintage cards are real gems, so failing means less certain, not hidden. The numbers are a starting point; WP1 checks them.

## 5. Phases

| Phase | What ships | Gate to move on |
|---|---|---|
| **0. Get ready** | Decisions, clean files, shared contracts | Owner answers the DECIDE items |
| **1. Trust** | False gem filter | 30 hand-checked cards, no obvious false gem |
| **2. The hook** | Collection card, list, reveal, condition question, paywall, Pro ranking | Owner tests on staging, then approves production |
| **3. Condition** | Centering, then corners and edges | Each passes its offline test first |
| **4. Nudges** | Scan tag, weekly push | Phase 2 is being used and dismissals are low |
| **5. The payoff** | Submission tracker, grade day, lifetime profit | People are sending cards |

The centering test needs no app changes, so it can run alongside phases 1 and 2.

**Everything goes to staging first. Production needs the owner's explicit yes each time.**

## 6. Condition check (rewritten 2026-12-30 after research)

Research: docs/condition-check-research-2026-12-30.md. Status: **promising, not proven. Do not build the app feature until the real-card test passes.**

### The flow
1. The profit check comes first. If the card pays at a PSA 9, no photo is needed.
2. If it needs a 10, offer **Check centering**. "Skip" is always there and leads to the self-condition question.
3. One guided photo of the front, then the back: no sleeve, plain contrasting background, card inside the guide. High-resolution capture; the scanner's crops cannot be used.
4. The app draws its lines on the photo. The person can drag them, with a zoom loupe.
5. The result is about centering only, then updates the money: "Too off-center for a PSA 10. Keep it raw and save $88."
6. A short guided look at corners, edges and surface, answered by the person. No automatic flaw claims in the first version.
7. The photo, lines and answer stay with that copy of the card.

### Messages
| Larger side, worst point | Front | Back |
|---|---|---|
| Centering looks good (both sides) | up to 53 | up to 73 |
| Too close to call | over 53, up to 57 | over 73, up to 77 |
| Too off-center for a PSA 10 (either side) | over 57 | over 77 |

- Based on PSA's reported current limit for a 10: about 55/45 front, 75/25 back. PSA's page blocked our check, so confirm it in a browser before launch. Store the limits with a date and source.
- Never predict a grade. Good centering never means "this is a 10".
- "Couldn't measure this one" for borderless fronts, sleeves, glare or busy backgrounds. Give one tip. It never uses up a free check. Offer the back when only the front can't be measured.
- The same photo must give the same answer.

### What the first offline test showed (synthetic photos, held-out cards)
| | Bar | No sleeve | Clear sleeve |
|---|---|---|---|
| Within 2 points | 90% or more | 97% | 99% |
| Refused | 20% or less | 15% | 22% (fail) |
| Off-center card called good | 0 | 1 of 382 (fail) | 0 of 214 |

On 25 real photos it measured 14, and 10 switched between measured and refused after small edits. Real accuracy is unknown because no card was measured by hand.

### Next test (gate for building)
- 20-30 real bare cards, several clearly off-center, two separate photos of each side, plus a trusted measurement (flatbed scan preferred).
- Fix first: picture window mistaken for the card, copyright text mistaken for the border.
- Bar: within 2 points on 90% or more of measured cards; refuses 20% or fewer of bordered cards on a plain background; zero cards truly worse than 55/45 called "looks good"; two photos of one card agree within 2 points.

### Later, each behind its own test
- White corners and edges: the best study found used a flatbed scanner and still missed 17% and wrongly flagged 9%. Measure false alarms per card, not per corner.
- Scratches: guided tilt under a light only.

### Free and Pro
- Recommendation: **1 free centering try, then Pro. DECIDE.** Reviewers asked for 2-3 tries, but the 3 free profit checks already show value first. A failed measurement does not use the try.
- Failed measurements are free. No separate subscription and no small monthly cap on Pro.

### Photos and privacy
- Private, never public. Keep the photo with the card only if the person saves it; otherwise delete it after 90 days. Update the privacy page before launch.
- Using photos to improve the check needs its own clear opt-in. Do not train on eBay photos.

## 7. How we'll know it works

Funnel: card shown → list opened → check started → result → paywall seen → purchase.

- **Main number:** purchases that started from grading.
- **Also watch:** people who do 1 check, people who reach the 4th, dismissals, and whether scanning drops.
- Compare with the two weeks before launch. For reference, 44 people had used the grading check on 1.5.x.
- **Stop and rethink** if scanning or 4-week return falls, or if people report wrong gems.

## 8. Decisions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Replace the free top 3 with 3 checks in new versions? | Yes |
| 2 | Free centering checks | 1 free try, then Pro (owner worried free monthly checks mean nobody pays) |
| 3 | Free submission tracking | 1 open submission |
| 4 | Name for cards that need a 10 | "Only if it's a 10" (clearer than "10 or bust") |
| 5 | Test pass bars in section 6 | As written |
| 6 | Photos of 20-30 raw cards | Needed for the centering test |

---

# Technical detail (for agents)

## 9. Rules for every subagent

Paste this at the top of every agent prompt:

> Read /Users/stephenchan/Code/spotlight/AGENTS.md, the scoped AGENTS.md for your area, and docs/grading-gems-plan-2026-12-29.md sections 3, 4 and 10 before editing. Work in the existing checkout on main. Do NOT run git checkout, reset, stash, merge, branch, add, commit or push. Edit only the files your work package owns; other agents are editing the rest right now. If you need a change elsewhere, report it instead of making it. Do not deploy, publish an OTA, call paid APIs or touch production. Use design-system tokens and components. State how the change behaves on Android. Run your package's tests and report the exact results, including failures.

The main session owns git, integration, deploys and conflicts. It commits only this plan's files after each wave.

**Before wave 1:** `backend/server.py`, `backend/raw_visual_index.py`, `backend/visual_index_incremental.py`, a backend test and `dev-screen-host.tsx` have uncommitted changes from other work. Commit or finish those first.

## 10. Contracts, first version (FROZEN 2026-12-30)

Replaces the earlier draft. First version = profit check, list, paywall moments, Pro ranking. No photos, no scan tag, no push, no tracker.

### Shared words
- **Best bet** = band `gem`. App copy never says "gem", "band" or a PSA grade outside a card's own result and the Pro ranking.
- A candidate is one (card_id, printing) the owner holds raw, any quantity. Dismissed and unknown-price cards are left out.

### Trust and bands: `backend/grading_trust.py` (WP1)
```python
BANDS = ("gem", "needs_ten", "thin")
def untrusted_reason(raw_price_usd: float, prices: dict[str, float]) -> str | None: ...
    # prices = one grader's {grade: usd}. None = trusted. Otherwise a short code for logs.
def candidate_band(card_eval: dict) -> str | None: ...
    # card_eval = grading_plan.evaluate_card(...) result. None = not a candidate.
```
- `gem`: PSA is the verdict grader without fallback, trusted, not thin, action `grade`, and at least $10 profit at a 9 (less than that = `needs_ten`).
- `needs_ten`: same, action `sell_raw` (loses at a 9, profit at a 10 is at least MIN_PROFIT_USD).
- `thin`: PSA, trusted, thin prices, possible profit. Listed, never in a dollar total.
- Everything else, including every untrusted price: None. An untrusted card is not listed at all.
- Starting rule: raw price at least $5; PSA 9 at most 25x raw; plus a limit on the PSA 10 that rejects XY69 Rayquaza-EX (raw $245, 9 $6,008, 10 $49,926) and keeps Base Pikachu 58 (raw $6, 9 $100, 10 $506), Jungle Vaporeon 28 (raw $21, 9 $135, 10 $447) and Base Venusaur 15 (raw $144, 9 $579, 10 $3,493).
- `evaluate_card` treats an untrusted verdict grader as thin, so the card page, plan and chat stop showing an exact profit for it.

### Storage (WP4)
- `grading_candidates(card_id, variant_key, band, raw_usd, net9_usd, net10_usd, cost_usd, computed_at, PRIMARY KEY(card_id, variant_key))`. `band` NULL = checked, not a candidate. `cost_usd` = fee + shipping. `variant_key` = lower-cased printing or ''.
- `grading_candidate_dismissals(owner_user_id, card_id, variant_key, created_at, PRIMARY KEY(owner_user_id, card_id, variant_key))`
- `grading_check_answers(owner_user_id, card_id, variant_key, self_condition, result, net_usd, avoided_usd, checked_at, PRIMARY KEY(owner_user_id, card_id, variant_key))`
- Both owner tables join the account-deletion list.
- Rows older than 36 hours, or missing, are recomputed in the background. Requests never wait for them. No AI call, no provider credit.

### `GET /api/v1/collection/grading-candidates?limit=10&offset=0` (signed in, not guest)
```json
{
  "headline": {"kind": "money", "count": 5, "totalUpToUsd": 6379, "bestBetCount": 2,
               "foundUsd": 0, "bestBetsFound": 0, "avoidedUsd": 0, "leftToCheck": 5},
  "tryFirst": {"cardId": "base2-28", "variant": "Unlimited"},
  "candidates": [{"cardId": "base2-28", "variant": "Unlimited", "name": "Vaporeon", "setName": "Jungle",
                  "number": "28/64", "imageUrl": "https://...", "rawPriceUsd": 21.44, "quantity": 1, "answer": null}],
  "total": 5,
  "checks": {"used": 0, "limit": 3},
  "pending": false
}
```
- `kind`: `money` (2 or more priced candidates), `single` (exactly one candidate, or fewer than 2 with a dollar value: no totals, both dollar fields null, bestBetCount null), `scan_more` (no candidates), `caught_up` (candidates exist, all checked).
- `totalUpToUsd` = sum of positive PSA 10 profits over `gem` and `needs_ten`, whole dollars, each card once. `foundUsd` = PSA 9 profit of best bets already checked. `avoidedUsd` = costs of cards answered `keep_raw`.
- Order: raw price high to low, then card id, then variant. `tryFirst` = the unchecked best bet with the highest PSA 9 profit, else the unchecked card with the highest PSA 10 profit, else null. It also stays in its normal place in `candidates`; the app pins it and hides the duplicate.
- `checks`: the existing monthly counter. `limit: null` = no limit applies (Pro, or the paywall is off for this person).
- `answer`: null until checked, then `{"result": "grade|only_at_top|keep_raw|could_be", "netUsd": 68, "avoidedUsd": null}`.
- **An unchecked card must never carry** band, net, graded price, cost, reason or any order hint beyond raw price. Totals are collection-wide only. A test enforces this on the JSON.
- 404 on older servers = the app keeps today's "Grade my collection" button.

### `POST /api/v1/cards/{id}/grading-answer`
Body `{"variant": "…"|null, "selfCondition": "perfect"|"flaws"|null}` → `{"answer": {…}, "checks": {…}}`
- 409 `check_required` unless this person's check for the card and printing was already served by the existing `GET /cards/{id}/grading-plan` (which does all counting and the 429 paywall). This route never charges.
- best bet → `grade` (condition ignored). `needs_ten`: perfect → `only_at_top`; flaws → `keep_raw` with `avoidedUsd`; null → 400. `thin` → `could_be`, no dollars. Not a candidate → `keep_raw`.
- Answering again replaces the old answer.

### `POST /api/v1/collection/grading-candidates/dismiss`
Body `{"cardId", "variant"}` → 204.

### Unchanged
`/cards/{id}/grading-plan`, `/collection/grading-plan` and its jobs keep today's behavior for older app versions, including the free top 3 rows. The new app only opens the collection plan for Pro.

### API client (WP3)
Repository methods: `getGradingCandidates({limit?, offset?})` → `GradingCandidates | null` (null on 404), `answerGradingCheck({cardId, variant, selfCondition})`, `dismissGradingCandidate({cardId, variant})`. Types `GradingCandidates`, `GradingCandidate`, `GradingCandidatesHeadline`, `GradingCheckAnswer`. Mock repository: off by default behind the existing `gradingAgentEnabled`, with a settable fixture for every headline kind, stateful answers and a 3-check limit.

### App copy (owner approved)
| Place | Copy |
|---|---|
| Collection button, `money` | ✦ Make up to $6,379 more by grading |
| `single` | ✦ 1 card could be worth grading |
| `scan_more` | ✦ Scan more cards to find ones worth grading |
| `caught_up` | ✦ Your grading results |
| List title | Cards to check |
| List header, nothing checked | You could make up to **$6,379** more by grading these cards / If they all get top grades. **2 are your best bets.** (second sentence only when bestBetCount is 1 or more) |
| List header, after a find | **+$68** found so far / 1 more best bet to find. |
| List header, checked but no find | 4 cards left to check / 2 of these are your best bets. |
| Counter | 3 free checks left this month · $88 in grading costs avoided |
| Pro row (not Pro, limit set) | See every answer now · Pro › |
| Question | How does yours look? Looks perfect / It has flaws |
| Verdict wording | Worth grading / Only if it's a 10 / Keep it raw / Could be worth it |
| Paywall: Pro row | 2 of your 5 cards are your best bets |
| Paywall: 4th check | You have 1 more best bet to find; if none left: See your best cards to grade, in order; if unknown: Is this card worth grading? |
| Pro ranking title | Best cards to grade |

"Compare graders · Pro" stays hidden for free users until they have one answer.

### RevenueCat paywall (owner asked, 2026-12-30)
The app sets the `headline` variable. The subtitle and benefit rows live in RevenueCat, so they change there: add a `subtitle` variable if the editor supports it ("See which ones and how much you could make."), and lead the benefits with Unlimited grading checks, Your best cards to grade in order, Compare every grader. Staging project first, after WP7 lands. **Do not touch the production RevenueCat paywall until Apple has finished reviewing iOS 1.6.0 (owner, 2026-12-30).** After that it still changes only with the owner's explicit yes, and must still read well for older app versions that do not send the new variable.

### Analytics
`grading_nudge_shown {kind, count_bucket}`, `grading_candidates_opened {source}`, `grading_pro_row_tapped {checks_used}`, `grading_check_started {source}`, `grading_check_result {result, self_condition}`, `grading_candidate_dismissed`. New paywall sources: `grading_candidates` (Pro row), `grading_candidate_check` (4th check).

## 11. Work packages

### Wave 1 (parallel)
**WP1. False gem filter** (backend)
- Owns: `backend/grading_plan.py`, new `backend/grading_trust.py`, `backend/tests/test_grading_plan.py`, new `backend/tests/test_grading_trust.py`
- Do: one function that returns the band; `evaluate_card` downgrades untrusted results to the existing thin wording. Cover card page, collection plan and chat with the same rule.
- Done when: Sudowoodo me4-43 and Persian sv3pt5-53 give no exact profit; Vaporeon base2-28 and Venusaur base1-15 keep theirs with the 12-29 prices; a list of 30 borderline cards is ready for hand checking.

**WP2. Centering offline test** (tools, no app)
- Owns: new `tools/centering_eval/`
- Do: `photo_card_detector.py` can locate the card but cannot be the measurement (rotated rectangle, 630px output); fit the four real edges and flatten to 1008px or wider; measure borders; report error, refusals and overlay images. Start with synthetic shifted cards, then the owner's photos. Photos stay out of git.
- Done when: a one-page report against the section 6 bar. No pass, no feature.

**WP3. API client contract and mocks**
- Owns: new `grading-candidates-wire.ts` and mock data in `packages/api-client/src/spotlight/`, plus `repository.ts`, `types.ts`, `index.ts` and their tests
- Do: section 10 types, tolerant parsing, all four headline states. A 404 means an older server: hide the feature and keep today's button.

### Wave 2 (parallel, after contracts freeze)
**WP4. Candidates backend**
- Owns: new `backend/grading_candidates.py`, new nightly script and tests, and all `backend/server.py` route wiring for this wave
- Needs: WP1. Follow the `grading_plan_jobs.py` pattern for yielding to scans.
- `tryFirst` is the best solid gem; with no gem, the card with the best PSA 10 result. It moves to the next one once checked.
- Done when: leak test passes, a 1,000-card collection responds in under 300 ms from stored rows on staging, account deletion covers the new tables.

**WP5. List and reveal screens**
- Owns: new `features/grading/screens/grading-candidates-screen.tsx`, new `grading-reveal-screen.tsx`, new components beside them, new routes in `app/(sheet)/grading/`, their tests
- Do: pinned card, 10 rows then "Show all", counter, reveal, condition question, result, next card. Respect reduced motion. Copies share a row but each copy can have its own answer.
- Flip with the installed animation library; no new native module.

**WP6. Collection card**
- Owns: `features/grading/components/grading-collection-actions.tsx` and new `grading-gems-card.tsx`, tests
- Do: replaces the "Grade my collection" button in the same spot, all four messages. Loads after the collection and reserves its space so nothing jumps.

**WP7. Paywall and Pro ranking**
- Owns: `features/monetization/`, `grading-plan-screen.tsx`, tests
- Do: new sources and headlines; plan screen becomes "Best cards to send" for Pro: solid gems first, then cards the person marked perfect (or that passed the photo check). Unchecked cards that need a 10 stay out of the package total. Free users go to the list. "Maybe later" returns to the exact place they left.

### Wave 3 (one agent at a time)
**WP8. Integration**
- Owns: `portfolio-screen.tsx`, `analytics-events.ts`, `dev-screen-host.tsx`, `dev-repository.ts`
- Do: wire WP3-WP7 together, add dev screens for every state, screen names for analytics.

**WP9. Independent review**
- Edits nothing. Looks for answer leaks, double charging, wrong counters, older-app behavior, guests, Android, long names, 0/1/300-card collections and slow networks.

**WP10. Simulator run**
- On the iPhone simulator, without dev-screen auth bypass: collection → list → 3 checks → paywall → later → Pro. Screenshots of every step.

### Wave 4: condition check (only after WP2 passes)
| WP | Owns |
|---|---|
| **WP11. Condition backend** | new `backend/condition_check.py`, tests, this wave's `server.py` wiring; private storage, 90-day deletion, caps |
| **WP12. Capture and result UI** | new `features/grading/condition/`; existing camera library; front, back, retake, overlay |
| **WP13. Corners and edges test** | new `tools/corner_eval/`; needs approval for its AI spend |
| **WP14. API client** | same files as WP3, after WP3 is merged |

### Wave 5: nudges
- **WP15. Scan tag:** `scanner-screen.tsx` only. Asked after the row settles, never on the scan path. Skipped when the row already has a chip. One per session. About 1 in 5 priced cards would qualify in the live count, so the cap matters.
- **WP16. Weekly push:** `market_alerts.py` and notification settings. Only when a card newly becomes a solid gem. Has its own off switch.

### Wave 6: payoff
- **WP17. Submission tracker** on `grading_submissions.py`: status dates, grade guesses.
- **WP18. Grade day:** enter grades, reveal, convert the entry to a slab, lifetime profit. Losses always show.

## 12. Order at a glance

~~~
Contracts ─┬─ WP1 filter ───────── WP4 candidates ─┐
           ├─ WP3 client ─┬─ WP5 list + reveal ────┤
           │              ├─ WP6 collection card ──┼─ WP8 ─ WP9 ─ WP10 ─ staging ─ owner OK ─ production
           │              └─ WP7 paywall + Pro ────┘
           └─ WP2 centering test ── pass ── WP11-14 ─ staging
~~~

## 13. Tests and release

- Backend: `test_grading_plan`, `test_grading_plan_jobs`, `test_grading_daily_caps`, `test_collection_grading`, `test_grading_submissions`, `test_pro_entitlements`, plus new suites.
- App: focused grading and monetization suites, then `pnpm check`.
- Backend first, then the app: `pnpm backend:deploy:staging`, then `pnpm frontend:update:staging`. Phases 1-3 are planned without new native code, so an OTA should be enough; the fingerprint gate confirms it.
- Staging graded prices are from July (no provider key), so check numbers on production data read-only before launch.
- Rollback: app OTA back to the previous update. New tables and routes are additive and can stay.
- Check whether iOS 1.6.0 is approved before planning the production date.
