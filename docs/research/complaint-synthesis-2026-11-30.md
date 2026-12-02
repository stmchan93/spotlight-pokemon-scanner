# What competitors' users complain about → what Ekalight should build (2026-11-30)

Sources (all in this folder): `complaints-holodex-rarecandy-2026-11-30.md`,
`complaints-psa-app-2026-11-30.md`, `complaints-tcgplayer-pricecharting-2026-11-30.md`.
About 3,600 store reviews, mostly Google Play (Apple's review feed was flaky); no Reddit.

## The pattern across all five apps

| Theme | Who it hurts | Ekalight today |
|---|---|---|
| Scan caps / paywalled basics | HoloDex (#1, 38% of negatives: 35-scan lifetime cap) | Unlimited, free: **say it loudly** |
| Wrong matches, wrong printing/language | Rare Candy (38%), PriceCharting (65%), TCGplayer (40%), HoloDex ("everything holo") | Strong matcher + correction; protect it |
| Updates that broke the app | Rare Candy (June), PSA (Sept 23 rebuild), TCGplayer 5.6 | Release gate needed for the scanner |
| Login loops | PSA (18%), TCGplayer (28%), Rare Candy (14%) | Guest mode; keep sign-in out of the scan path |
| Prices people don't trust | PriceCharting (parallels, fake sales), Rare Candy (LP > NM), HoloDex | Sold comps + sources; add guards |
| AI grades that don't match PSA | HoloDex (26%) | Honest EV, not fake grades; publish accuracy |
| Grading fees, waits, lost/damaged cards | PSA the company (~35% of its negatives) | Grading planner exists; tracking doesn't |

## Ranked build list

| # | Build | Free / Pro | Effort | Why now |
|---|---|---|---|---|
| 1 | **Update PSA fees** in `backend/data/grading_fees.json`: Value $39.99 reopened Oct 29, Standard 70–80 days, Priority 50–60 (verify on psacard.com) | — | Minutes, no OTA | Worth-grading currently overstates PSA cost and wait |
| 2 | **Ship deal radar / eBay listing alerts to prod** | Pro | Small (built, staging-only) | PriceCharting launched "Deal Sniper" at $6/mo in Nov |
| 3 | **Import a collection** from TCGplayer / Collectr / CSV | Free | Medium (`docs/collection-import-experience-plan-2026-07-18.md`) | Unhappy TCGplayer/Collectr users can switch in one tap |
| 4 | **Grading suite**: cost + wait planner across graders (current fees, value caps, upcharge if it grades high, break-even grade) → **submission tracker** ("day 47 of 70–80", missed-date alert) → **pre-ship condition snapshot** (timestamped photos + centering as evidence) | Planner free taste, rest Pro | Planner built; tracker + snapshot new | PSA's company complaints; pairs with Grade my collection |
| 5 | **Grading you can try**: one free grade-estimate a day + a published record of our estimates vs real returned grades | Free taste → Pro | Medium (needs returned-grade data) | HoloDex's trust collapse |
| 6 | **Price trust**: show the sales behind every price (confirm the checked sold-comps work is live), never show LP/MP above NM, label source and "no recent sales", filter fake/outlier sales | Free | Small–medium | PriceCharting / Rare Candy complaints |
| 7 | **Scanner protection**: run the show-holdout accuracy check before any scanner change or OTA ships; add a Normal / Holo / Reverse default for bulk scanning | Free | Small | Every competitor's #1 complaint; Rare Candy's June regression |
| 8 | **Share-sheet price check + centering** (share any photo or eBay screenshot → identity, price, centering) | Price free, centering Pro | Needs a native build | PriceCharting shipped a generic version |
| 9 | **Per-grade population + gem rate** next to graded prices | Pro | Data project (no official PSA API) | Removed from PSA's app in the rebuild; power users miss it |
| 10 | **Pack value: "rip it or buy the single?"** | Free hook | Medium (researched 9/24) | Honest side of Rare Candy's Instapack backlash |

Small asks worth batching: manual add of a graded card, sort by set number + dense list view,
Face ID / stay signed in, dark mode, shareable custom sets.

## Positioning (no build): "Unlimited scans, free forever. No login to scan."

HoloDex's top complaint is the scan cap; Rare Candy's top praise is free unlimited scanning; PSA and
TCGplayer users complain about login loops. Ekalight already has all three answers.

## Not doing

- Non-USD currency display (Rare Candy's top wish): conflicts with the USD-only rule.
- Chinese / Korean cards: requested in several apps, but no catalog source; a data project.
- Fake "AI grade" numbers: the low-trust tier; stay with EV + measurable evidence.
