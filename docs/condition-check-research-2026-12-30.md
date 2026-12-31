# Condition check research (2026-12-30)

Five research tasks run for the Grading Gems plan (docs/grading-gems-plan-2026-12-29.md, section 6). Findings are as reported by each task; web reviews are anecdotes, and vendor claims are marked as such. The local photo inventory is left out because it lists private scan files.


---

# Part: App reviews

# AI grading and centering apps: what recent App Store reviews say (read 2026-12-30)

Source: Apple's public US review feed and public App Store listings. 832 written reviews collected across seven apps; 148 are from Sept to Dec 2026. This adds to Part A of docs/competitor-research-centering-grading-collecting-2026-09-09.md and does not repeat its feature tables.

**Main finding.** People want a fast answer to "is this worth sending in?". They turn on apps that charge before showing one result, give nearly every card the same number, or change the number on a rescan. The best-liked model in this set is a measurement the user can see and adjust, sold once for $4.99.

## Read this first: limits
- **Fewer recent reviews than hoped.** Only HoloDex (97 since Sept 1) has a solid recent sample. Card Grader Pro has 21, Evo 13, CardGrade 8, Jade Lizard 7, ZeroPop 2, Rectifi 0. Older reviews fill the gaps and may describe bugs since fixed.
- Reviews are self-selected. Star splits here are for WRITTEN reviews and are much harsher than the store averages, which include silent star taps.
- Some 5★ reviews look prompted: Card Grader Pro reviews mention giveaways (2026-01-08, 2026-03-01), one CardGrade 5★ cites free credits (2026-05-22), and two HoloDex users were asked to rate before using the app (2026-05-11, 2026-06-18). Treat short praise as weak evidence.
- Theme counts are my hand tags after reading. One review can sit in several themes, and borderline calls could move a count by a few.
- **Not read:** Android reviews, other countries, Reddit, star-only ratings, developer replies, and reviews older than the feed returns (HoloDex stops at 2025-11-17). No app was installed, so paywall details come from reviewers and listings.
- Apple blocked nothing. No other site was used.
- **Quotes:** you asked for 2-3 per theme. I was limited to one short quote from web sources, so themes use dated paraphrases instead. The raw text is in reviews.json beside this file.

## 1. Per app
"Mentions grading" is a keyword match (grade, grading, centering, PSA, CGC, BGS), so it misses vague wording and includes some passing mentions. Star splits run 1★/2★/3★/4★/5★.

| App | Store average (ratings) | Reviews read | Date range | Mention grading or centering | Star split of those | Since Sept 1: all / mention grading / split |
|---|---|---|---|---|---|---|
| HoloDex | 4.83 (27,766) | 381 | 2025-11-17 to 2026-12-28 | 158 (41%) | 85/29/14/9/21 | 97 / 23 / 10/2/4/2/5 |
| CardGraderPro | 4.75 (5,438) | 265 | 2025-03-23 to 2026-12-19 | 156 (59%) | 44/16/18/5/73 | 21 / 13 / 8/2/1/0/2 |
| ZeroPop | 4.56 (147) | 13 | 2026-04-11 to 2026-11-15 | 9 (69%) | 3/2/0/0/4 | 2 / 2 / 1/0/0/0/1 |
| Rectifi | 4.97 (33) | 3 | 2026-05-21 to 2026-06-13 | 3 (100%) | 0/0/0/0/3 | 0 / 0 / 0/0/0/0/0 |
| JadeLizard | 4.73 (2,727) | 100 | 2024-10-11 to 2026-12-18 | 47 (47%) | 9/3/1/4/30 | 7 / 2 / 1/0/0/0/1 |
| CardGrade | 4.78 (363) | 46 | 2026-03-13 to 2026-12-21 | 25 (54%) | 3/1/2/2/17 | 8 / 4 / 3/0/0/0/1 |
| Evo | 4.60 (139) | 24 | 2026-06-14 to 2026-12-27 | 13 (54%) | 3/0/0/0/10 | 13 / 8 / 2/0/0/0/6 |
| **All** | | **832** | | **411 (49%)** | | **148 / 52** |

- **HoloDex:** grading is what drags it down. Of reviews mentioning grading, 114 of 158 are 1-2★ and 21 are 5★. In reviews since Sept 1 that do not mention it, 47 of 74 are 5★.
- **Card Grader Pro:** split. 73 of 156 are 5★, mostly short and early 2026. Since Sept 1, 15 of all 21 reviews are 1-2★, led by ads and false "fake" or "in a sleeve" rejections.
- **Evo:** 6 of the 8 recent grading mentions are 5★, three of them from one day (2026-12-26), several by self-described early testers.

## 2. Ranked themes
Columns: total reviews, since Sept 1, star split, apps.

| # | Theme | Total | Recent | Stars 1-5 | Where |
|---|---|---|---|---|---|
| 1 | Grading or centering result locked or tightly capped | 72 | 11 | 43/10/11/5/3 | HoloDex 56, JadeLizard 6, Evo 5, CardGrade 3, CardGraderPro 1, ZeroPop 1 |
| 2 | Could not get a result: errors, camera, focus, card not found | 68 | 9 | 46/11/9/1/1 | CardGraderPro 28, HoloDex 27, JadeLizard 10, CardGrade 3 |
| 3 | Same score for everything, or damaged cards score high | 51 | 4 | 25/12/12/2/0 | CardGraderPro 34, HoloDex 15, JadeLizard 1, CardGrade 1 |
| 4 | LIKED: helps decide what to send, saves money | 39 | 2 | 0/1/0/0/38 | CardGraderPro 20, JadeLizard 9, ZeroPop 3, CardGrade 3, Evo 2, HoloDex 1, Rectifi 1 |
| 5 | Ads interrupt the check | 31 | 12 | 26/1/2/1/1 | CardGraderPro 21, JadeLizard 10 |
| 6 | Same card, different score on rescan | 18 | 4 | 12/5/1/0/0 | HoloDex 9, CardGraderPro 5, JadeLizard 3, CardGrade 1 |
| 7 | Centering measured wrong or inconsistently | 16 | 1 | 7/6/0/1/2 | HoloDex 8, JadeLizard 6, CardGraderPro 2 |
| 8 | Real card called fake, sleeved, or its design called damage | 13 | 10 | 12/1/0/0/0 | CardGraderPro 10, HoloDex 2, ZeroPop 1 |
| 9 | LIKED: cheap or one-time price is worth it | 12 | 1 | 0/0/0/0/12 | JadeLizard 12 |
| 10 | Paid human review: liked | 7 | 0 | 0/0/0/1/6 | CardGraderPro 7 |
| 11 | Paid human review: distrusted | 5 | 0 | 3/2/0/0/0 | CardGraderPro 5 |
| 12 | Check not saved to the card in the collection | 3 | 0 | 2/0/0/1/0 | HoloDex 3 |
| 13 | Score follows the condition the user picked | 3 | 0 | 0/0/1/1/1 | HoloDex 3 |

Evidence behind each (paraphrased):
1. **Locked.** HoloDex 2026-09-07 (1★): "Only reason I got app was for that." HoloDex 2026-05-13 (4★) would consider paying after 2-3 free tries. HoloDex 2026-08-29 (1★) left because there were no free grades to test.
2. **No result.** HoloDex 2025-12-06: repeated waits of 30-60 minutes ending in an error. CardGrade 2026-10-24: almost 50 photos of certain cards without a good one. Jade Lizard 2026-03-07: wants to override the detector and take the photo. The HoloDex cluster is mostly Dec 2025 and the Card Grader Pro camera bug is mostly Dec 2025 to Mar 2026.
3. **Same score.** HoloDex 2026-12-25: a card cut in two still scored 10 (the reviewer did not have Pro, so it is unclear what screen this was). HoloDex 2026-06-14: a deliberately creased card scored 9.7. CardGrade 2026-09-22: about 50 cards, all 9. Card Grader Pro 2026-11-01: every card a 6.
4. **Helps decide.** HoloDex 2026-09-24: use it before sending a card in blind. Jade Lizard 2026-06-30: avoided sending several weak cards. Evo 2026-12-01: likes seeing problem areas and correcting a wrong card type without rescanning.
5. **Ads.** Card Grader Pro 2026-10-18: three ads, then a rejection. Card Grader Pro 2026-09-07: wants the error before the ad. Jade Lizard 2026-11-16: three or four ads per card.
6. **Rescans.** CardGrade 2026-12-21: 6, 10, then 8, though centering repeated. HoloDex 2026-09-17: different each time even on a phone stand. Card Grader Pro 2026-12-05: suspects a scam because of it.
7. **Centering.** Jade Lizard 2026-10-16: off-center cards read 50/50. HoloDex 2026-05-06: cards measured at 48/52 elsewhere were called worse than 60/40. HoloDex 2026-05-18: wants to drag the borders. Counterpoint: HoloDex 2026-12-26 thinks centering is good but says print lines are missed.
8. **False alarms.** Card Grader Pro 2026-09-01: the user ripped up a card after a fake warning, then decided it was real. Card Grader Pro 2026-10-28: cards from a sealed box called fake. HoloDex 2026-04-24: printed artwork marked as surface damage.
9. **Price praise.** Jade Lizard 2026-04-15 and 2026-01-31: one-time purchase is a relief from subscriptions. 2026-08-17: one-time premium helps a lot.
10-11. **Human review.** 2026-04-28 likes the low price; 2026-02-10 likes a daily review for subscribers. Against: 2026-01-21 says ten separate cards were treated as duplicates; 2026-01-28 doubts a person was involved.
12. **Not saved.** HoloDex 2026-05-22 and 2026-06-30 want the result attached to the card; 2026-07-09 lost paid results. Small count, but direct evidence for Ekalight because it already holds the collection.
13. **Leading question.** HoloDex 2026-03-22: the same card scored 5.6 as played and 7.2 as undamaged.

## 3. App result versus a real grade
58 reviews make a comparison: app too low 30, match or close 16, app too high 9, off with direction unclear 2, mixed 1.

These are unverified anecdotes, **not an accuracy rate**. Two groups should be kept apart:
- **Cards sent in after the app check (31):** match 14, too high 7, too low 7, unclear 2, mixed 1. This is the fairer test, and the too-high cases are where users say they lost money.
- **Already-graded cards or images (27):** too low 23, too high 2, match 2. Scanning through plastic adds glare and edges, so a low result is partly expected. But users do this test routinely and judge the app by it.

One review suggests the slab label can sway the result: a CGC 10 scored 8 with its label covered and 10 with it visible (Card Grader Pro, 2026-03-01).

| App | Date | Stars | Test | What the user reported | Result |
|---|---|---|---|---|---|
| HoloDex | 2026-11-20 | 1★ | Sent in afterwards | Predicted 9 and 10; PSA gave 7 and 5 | App too high |
| HoloDex | 2026-11-19 | 5★ | Sent in afterwards | Almost the same grades (no numbers, grader not named) | Match |
| HoloDex | 2026-11-18 | 2★ | Sent in afterwards | Says every card sent to several graders got the exact predicted grade | Match |
| HoloDex | 2026-10-26 | 1★ | Sent in afterwards | PSA came back at least 1.5 to 2 grades below the app, after repeat app scans | App too high |
| HoloDex | 2026-10-09 | 1★ | Sent in afterwards | App 9.6; real grade 6 on an older card, about $150 spent (grader not named) | App too high |
| HoloDex | 2026-09-19 | 3★ | Sent in afterwards | App 1 to 2 points off; direction not stated | Off, direction unclear |
| HoloDex | 2026-08-06 | 2★ | Sent in afterwards | 11 cards predicted 9.5 or 10; PSA gave 6, 7 and 8 | App too high |
| HoloDex | 2026-07-24 | 1★ | Sent in afterwards | Predicted 10; came back 9 (grader not named) | App too high |
| HoloDex | 2026-06-06 | 1★ | Cracked-out card | Previously graded cards, cracked out: app about one grade too high on average | App too high |
| HoloDex | 2026-05-20 | 2★ | Sent in afterwards | Never once got the estimated grade; direction not stated | Off, direction unclear |
| HoloDex | 2026-05-18 | 2★ | Sent in afterwards | App gives 9 to everything, including cards PSA made 10 | App too low |
| HoloDex | 2026-04-12 | 1★ | Tested on a slab / graded card | PSA 10 slabs all scored 9, as did damaged cards | App too low |
| HoloDex | 2026-04-06 | 3★ | Tested on a slab / graded card | PSA 10 slab topped out at 9.4 | App too low |
| HoloDex | 2026-04-04 | 1★ | Tested on a slab / graded card | Three CGC Gem Mint 10s all scored 9 | App too low |
| HoloDex | 2026-03-17 | 4★ | Tested on a slab / graded card | Slabbed 10 got an 8 for centering | App too low |
| HoloDex | 2026-03-04 | 2★ | Tested on a slab / graded card | Several PSA 10 slabs, all 9.3 or lower | App too low |
| HoloDex | 2025-12-14 | 1★ | Tested on a slab / graded card | Already-graded 9.5 scored 3.5 (grader not named) | App too low |
| Card Grader Pro | 2026-08-27 | 2★ | Sent in afterwards | App 7; real grade 10 (grader not named) | App too low |
| Card Grader Pro | 2026-08-21 | 1★ | Tested on a slab / graded card | PSA 10s scored 6 and were called worn | App too low |
| Card Grader Pro | 2026-07-22 | 1★ | Photos of graded cards | PSA's own images of gem cards: no 10s, one 8; a 9 scored 6 | App too low |
| Card Grader Pro | 2026-07-18 | 1★ | Tested on a slab / graded card | PSA 10 scored 8 | App too low |
| Card Grader Pro | 2026-06-10 | 3★ | Sent in afterwards | Six cards predicted about 9 to 10: PSA gave three 10s, a 9, an 8 and a 7. The card predicted 10 throughout got the 9; the weakest prediction got a 10 | Mixed |
| Card Grader Pro | 2026-05-23 | 1★ | Tested on a slab / graded card | PSA 10 scored 7 (order of events unclear) | App too low |
| Card Grader Pro | 2026-04-28 | 2★ | Sent in afterwards | 50 cards to PSA: 3 exact, none under-predicted, most of the rest 2 or more too high | App too high |
| Card Grader Pro | 2026-04-26 | 2★ | Sent in afterwards | Paid HUMAN review said 6 on a 1957 Topps; PSA gave 2 | App too high |
| Card Grader Pro | 2026-04-17 | 2★ | Sent in afterwards | Everything 8 or lower in app; all came back PSA 10 | App too low |
| Card Grader Pro | 2026-03-27 | 1★ | Tested on a slab / graded card | PSA 10 scored 9 | App too low |
| Card Grader Pro | 2026-03-20 | 1★ | Tested on a slab / graded card | PSA 10 and CGC Pristine 10 both scored 8 | App too low |
| Card Grader Pro | 2026-03-17 | 5★ | Sent in afterwards | Predicted 10s came back PSA 10 | Match |
| Card Grader Pro | 2026-03-11 | 1★ | Tested on a slab / graded card | PSA 10 scored 7, then different scores on two more tries | App too low |
| Card Grader Pro | 2026-03-04 | 5★ | Tested on a slab / graded card | PSA 10 scored 8 | App too low |
| Card Grader Pro | 2026-03-01 | 1★ | Tested on a slab / graded card | CGC 10 with label covered: 8. Same card with label visible: 10 | App too low |
| Card Grader Pro | 2026-02-26 | 1★ | Tested on a slab / graded card | PSA 10 scored 8, like every other card | App too low |
| Card Grader Pro | 2026-02-14 | 5★ | Sent in afterwards | Predicted PSA 10 and got it | Match |
| Card Grader Pro | 2026-02-07 | 5★ | Sent in afterwards | One card, same grade (grader not named) | Match |
| Card Grader Pro | 2026-02-02 | 5★ | Sent in afterwards | About 100 cards, very close or exact (grader not named) | Match |
| Card Grader Pro | 2026-01-28 | 1★ | Tested on a slab / graded card | CGC 10 scored 8 | App too low |
| Card Grader Pro | 2026-01-22 | 5★ | Sent in afterwards | Exact or slightly stricter than PSA | Match |
| Card Grader Pro | 2026-01-10 | 3★ | Tested on a slab / graded card | CGC Pristine 10s scored 8 | App too low |
| Card Grader Pro | 2026-01-07 | 1★ | Sent in afterwards | 8 or less in app; PSA 10 | App too low |
| Card Grader Pro | 2025-12-23 | 3★ | Tested on a slab / graded card | PSA 10 scored 9 | App too low |
| Card Grader Pro | 2025-11-30 | 1★ | Cracked-out card | Cracked-out 9 scored 7 (grader not named) | App too low |
| Card Grader Pro | 2025-11-26 | 1★ | Sent in afterwards | No 10s predicted; all came back 10 (grader not named) | App too low |
| Card Grader Pro | 2025-11-25 | 5★ | Sent in afterwards | All predicted 10s came back PSA 10 | Match |
| Card Grader Pro | 2025-11-13 | 5★ | Sent in afterwards | Sends only predicted 10s; claims 95% success | Match |
| Card Grader Pro | 2025-11-04 | 2★ | Sent in afterwards | About 7 in app; came back 9s and 10s (grader not named) | App too low |
| Card Grader Pro | 2025-10-22 | 1★ | Tested on a slab / graded card | PSA 10 scored 7 | App too low |
| Card Grader Pro | 2025-08-30 | 5★ | Sent in afterwards | 300+ cards to six graders, claims 98% accuracy | Match |
| Card Grader Pro | 2025-04-21 | 5★ | Tested on a slab / graded card | All graded cards matched, incl. a CGC 5; a TAG 8.5 read as 9 | Match |
| ZeroPop | 2026-10-27 | 1★ | Tested on a slab / graded card | PSA 1 scored 6.5; PSA 6 scored 9 | App too high |
| ZeroPop | 2026-07-17 | 1★ | Tested on a slab / graded card | Several PSA 10s scored 8 to 8.5 | App too low |
| ZeroPop | 2026-05-10 | 1★ | Sent in afterwards | App 8 and 9; both came back 10 (grader not named) | App too low |
| CardGrade | 2026-08-02 | 5★ | Tested on a slab / graded card | Nearly matched earlier BGS grades, using a pro camera and lighting | Match |
| Evo | 2026-12-26 | 5★ | Sent in afterwards | More accurate than rival apps after all cards came back (no numbers) | Match |
| Evo | 2026-11-23 | 1★ | Tested on a slab / graded card | Beckett black label shown as 69% likely PSA 9 | App too low |
| Jade Lizard | 2026-03-29 | 5★ | Sent in afterwards | Predicted PSA 10 and got it; also never off on already-graded cards | Match |
| Jade Lizard | 2026-03-18 | 5★ | Sent in afterwards | About 85% success on 10s; blames the rest on non-centering flaws | Match |
| Jade Lizard | 2025-04-06 | 5★ | Sent in afterwards | A few cards came back at the suggested grade (grader not named) | Match |

Left out as too vague: users who expect a match but have no result yet, general "got my 10s" praise with no app prediction, and comparisons between apps only. HoloDex 2026-06-28 (predicted high 9s, all 8 or below) does not say who graded them.

## 4. Paywall complaints and their triggers
72 reviews complain about paying for, or running out of, grading or centering checks. 11 are since Sept 1.

| App | Count | Trigger |
|---|---|---|
| HoloDex | 56 | No free AI grade at all. Ads showing grading brought people in, then the first tap opened a subscription. Prices cited: about $8-13 a month or $30-50 a year. |
| Jade Lizard | 6 | Grade lookup or basic use behind Premium. Five of six are 1-3★; several predate 2026. |
| Evo | 5 | Subscription prompt after the first scan. Two say four free scans were promised but only one was usable (2026-08-13, 2026-08-23). Another refused to give card details (2026-12-24). |
| CardGrade | 3 | 10 grades for $4.99 a month makes users ration checks (2026-08-17); cap reached quickly (2026-07-31); purchase required before any scan (2026-05-18). The listing now shows a 3-day trial with 5 grades. |
| ZeroPop | 1 | Last free scan spent on a misread card (2026-08-16). |
| Card Grader Pro | 1 | Wants one free human grade (2026-05-19). Its free AI grade is praised; ads are the complaint instead. |

Separate from grading, HoloDex's lifetime cap of about 30-35 card scans drew 12 complaints since Sept 1, including one about failed matches using up scans (2026-12-06).

## 5. Current US prices (App Store listings, 2026-12-30)
Listings often omit the billing period. Where it is not in the name or description, I say so.

| App | Free | Paid |
|---|---|---|
| HoloDex | About 30-35 card scans, no AI grading (per reviews) | Weekly $4.99; "HoloDex Pro" $7.99 and "Monthly plan" $12.99; yearly $49.99. Offers at $24.99, $29.99, $34.99; other items $9.99, $39.99, $49.99 (period not shown) |
| Card Grader Pro | AI grade with ads (per reviews) | Pro $4.99/mo or $49.99/yr; Pro+ $9.99/mo or $99.99/yr; human grade $1.49 or $2.99; fast human grade $1.99, $3.49 or $4.99 |
| ZeroPop | 2 scans a month (an April review said 25) | Lite $3.99/mo (40); Pro $9.99/mo (150) or $79.99/yr; Ultra $24.99/mo (500) or $199.99/yr; packs 5/$0.99, 30/$4.99, 65/$9.99, 140/$19.99, never expire |
| Rectifi | Unlimited standard centering; 5 angle-corrected scans a week | Pro $7.99/mo, includes Condition Scan for 5 cards; "Pro 25" $29.99 and "Pro 50" $49.99 (contents not stated) |
| Jade Lizard | Centering with ads | Premium $4.99 one time; optional tips $0.99-$9.99 |
| CardGrade | 3-day trial with 5 grades on two plans, payment method required | Hobby $4.99, Starter $9.99, Pro $24.99, Business $74.99 a month; yearly $47.99, $95.99, $239.99, $719.99; credits 5/$4.99, 20/$9.99, 60/$29.99, 240/$99.99 |
| Evo | Limited free scans; amount disputed in reviews | Plus Monthly listed at $9.99, $11.99 and $19.99; Pro Monthly $19.99; Plus Yearly $59.99, offer $39.99 |

**New since the September research:** Rectifi now sells a Condition Scan: nine guided photos, then flagged areas the user can inspect. Its listing calls this disclosure rather than a grade and does not predict a PSA number. It is the closest match to Ekalight's idea. There are no reviews of it in the feed, so demand is unproven.

## 6. Lessons for Ekalight (my recommendations)
1. **DO show the evidence, not a PSA number.** Mark the spot on the photo and name what was seen. A single number is what users disprove with a slab.
2. **DO give a few complete free checks before any paywall.** Reviewers suggest 2-3. **DON'T** advertise the check without saying what is free.
3. **DON'T charge for a failed check.** Blurry photo, wrong card or no result should cost nothing, and the reason should appear at once.
4. **DO make rescans agree.** Test the same card several times before launch. If results differ, show a range or "not sure" rather than a new number.
5. **DO test obvious cases first:** creased, cut, badly off-center, pack-fresh, and slabbed. Slabs should be recognised and declined or clearly labelled, with the printed grade never used as a hint.
6. **DON'T ask the user for condition before the check, and DON'T call a card fake.** The first biases the answer; the second led someone to destroy a card. Use the known card design so artwork is not marked as damage.
7. **DO let users drag the centering lines, and take the photo themselves if detection fails.** Date the grading standards: Jade Lizard users noticed outdated PSA limits (2025-12-27) and averaging of the two directions (2025-09-20).
8. **DO save photos, findings and date to the card in the collection.** Keep it optional, with no ads in the flow. For price, avoid a small monthly cap; light free use plus the existing Pro plan fits this evidence better than another subscription.


---

# Part: Methods and capture flows

# Card condition check from phone photos: methods and UX research
Date: 2026-12-30. Read-only research. Scope: centering first, corner and edge whitening second, surface scratches last. No PSA grade prediction.

Labels: **[M]** measured evidence, with who measured it. **[V]** vendor claim or vendor description. **[A]** my own arithmetic, not a test. **[C]** read in our code.

## 1. Bottom line

1. **Build centering as a measurement, with lines the person can move.** Use classical geometry: true four-corner perspective correction, then local border measurement along each side. Do not ask an AI model for the ratio.
2. **Nobody publishes a phone-photo centering error measured against a physical reference.** I found no such figure for any app. Our 20-30 card test would be new evidence, and it decides the feature.
3. **Do not build centering on `backend/photo_card_detector.py` as it stands.** It fits a rotated rectangle, so it cannot represent a tilted card, and it outputs only 630 x 880 pixels [C]. WP2 in the plan currently says to reuse it. It can find the card roughly; a new step must refine the four real edges.
4. **Whitening: ship as "places to look", starting with Pokemon backs.** A colour check finds candidates; a vision model may filter them. The best published corner result, on 1200 dpi scans rather than phone photos, still missed 17% and falsely flagged 9% [M].
5. **Scratches: do not infer them from the front and back photos.** One photo is the wrong input. Start with a guided "tilt it under a lamp" self-check. Automated detection needs several lighting angles.
6. **The plan's label "Probably not a 10" is a grade prediction.** Replace it with "Outside PSA's published front limit".

## 2. How the apps capture and show results

Steps come from listings and official pages. I did not use the apps, and found no usable video walkthroughs or descriptions.

| App | Capture, in order | Result | What it admits | Error evidence |
|---|---|---|---|---|
| **Rectifi: centering** | Photo or listing image, sleeve or toploader allowed; auto-crop, or guided mode placing corners one at a time in a zoomed view; fires when stable and in focus; straightens, then measures on the phone | Ratios and which PSA/BGS/CGC limits they meet; border widths in mm (Pro); manual border adjustment | A reviewer says it is less accurate when not at 90 degrees | Own small test only (section 7) |
| **Rectifi: Condition Scan** | Remove sleeve, lay flat; 9 guided photos per side; review and retake; upload; back now or later | Numbered areas on surface, edges, corners; tap one to see it in all 9 views; drag to move through the lighting | "This is disclosure, not a grade". Nothing flagged is not a guarantee | No error rate |
| **Card Centering Calculator** (Jade Lizard) | Camera, library, file or URL; auto-capture when detected and level; auto edges or manual guides, zoom to 15x; Perspective Fix with corner markers; X/Y/Z sliders | Live ratios and best possible centering tier per grader; optional px/mm/inches; special e-Reader mode | Does not judge corners, edges or surface | None published |
| **HoloDex** | Point and scan, auto photo; gallery photos accepted for grading; developer advises stable light and a flat surface. Exact grading steps are not public | Centering, whitening and surface analysis, a report, and a "worth grading" view. Listing says instant; a release note says about 10 minutes | Little stated | 30-card test, section 7 |
| **ZeroPop** | Front and back on free; Pro adds four-angle scanning; can grade in the background | 1-10 score, four subscores, defects pinned on the photo, corner and edge close-ups; card straightened with the two measured edges drawn on it | Lighting, glare, sleeves and photo quality affect results; "low confidence" scans exist | None published |
| **CardGrade** | Free centering tool: sleeve off, plain surface, straight-on, front then back; auto lines, drag or nudge by one pixel with a loupe. Paid: full-card photo, or 8 corner macros with blur warnings and single-corner retake | Ratios and worse side; paid gives grades, subscores and confidence | "Photo-dependent"; no headline accuracy figure until validated | None published |
| **TAG** | Not a phone check in anything I found: cards are mailed in. Photometric stereo imaging (many lighting directions), software scoring, then human verification | Report with defect images, a slider blending colour and surface view, zoom, and only the defects that affected the grade | Human verification stage | None found |

Sources: [Rectifi listing](https://apps.apple.com/us/app/id6759215052), [Condition Scan](https://getrectifi.com/condition-scan), [Card Centering Calculator](https://apps.apple.com/us/app/id6661022837), [HoloDex](https://apps.apple.com/app/id6747442689), [ZeroPop](https://apps.apple.com/us/app/id6760512726), [CardGrade tool](https://cardgrade.io/tools/centering), [CardGrade app](https://apps.apple.com/app/id6759510902), [TAG process](https://help.taggrading.com/en/articles/10091666-what-are-the-steps-of-tag-s-grading-process), [TAG report](https://taggrading.com/pages/dig).

**Copy:** measured lines drawn on the straightened card; draggable lines with a loupe; retake one shot, not all; back is optional and can come later; each flag opens its own close-up.
**Avoid:** a 1-10 score, unexplained confidence percentages, and "best possible grade" wording.

Closest model to our goal: Rectifi. It also refuses to predict a grade.

## 3. Centering

### Recommended method
1. **Capture.** Card out of the sleeve, flat, on a plain contrasting surface. Phone parallel, using its level sensor. Prefer the main lens; avoid switching to ultra-wide macro. Lock focus and take 3 frames.
2. **Find the card roughly**, then fit a line or gentle curve to each of the four cut edges at full resolution. Intersect these for the true corners.
3. **Flatten with a homography** to the card's real proportions, at 20 px/mm or the photo's native scale, whichever is lower. Upscaling adds no information.
4. **Find edges to sub-pixel precision** on about 30-60 short scans across each side, by fitting the brightness or colour step. Reject outliers. This is standard image processing; I did not find a card-specific sub-pixel accuracy study.
5. **Measure cut edge to printed frame locally**, at matching points. Do not measure from an ideal rectangle. This limits errors from lens bend and card bow.
6. **Report the typical ratio and check the worst point.** PSA is quoted as judging the most off-center part ([secondary source quoting PSA](https://blakecrosley.com/blog/how-card-centering-is-judged)). If the border visibly tapers, say so.
7. **Use our card identity to pick a template**: which sides have a measurable frame for this set and layout.
8. **Compare the 3 frames.** If they differ by more than 2 points, ask for a retake.
9. **Show the lines.** Let the person adjust them; mark the result "adjusted by you".

### Expected error
| Item | Figure | Type |
|---|---|---|
| Modern Pokemon front border | About 2.4 mm; about 1.2-1.5 mm in EX and Diamond & Pearl sets | [M] by a blogger on catalog images, not physical cards |
| 0.1 mm error on one side of a 2.4 mm border | 1.0 point | [A] |
| 0.1 mm error on both sides, opposite directions | 2.1 points | [A] |
| Same one-side error on a 1.3 mm border | 1.9 points | [A] |
| Half-millimetre ruler misread on one side of a 2.4 mm border | About 4.7-5.8 points | [A] by the same blogger |
| 12 MP main camera at 20 cm | About 15 px/mm, so 0.1 mm is about 1.5 px | [A], assumes a 26 mm-equivalent lens |
| Tilt left uncorrected, 5 degrees at 20 cm | About 1.4 points left/right, 1.9 top/bottom | [A] |
| Tilt left uncorrected, 10 degrees at 20 cm | About 2.7 and 3.8 points | [A] |

**Planning estimate, not evidence:** about 1-2 points on flat, bordered, unsleeved cards with sharp edges; 2-4 on thin vintage borders. The proposed bar (within 2 points on 90%) is plausible but tight: it allows about 0.1 mm of error per side.

**The hand measurement must be better than the app.** A ruler cannot prove a 2-point error. Use a flatbed scan at 1200 dpi with a printed scale, measured twice. Digital calipers risk marking the card.

### Evidence from existing work
- **CenteringCheck report.** 10,000 PSA cards sampled, 4,840 with a datable standard. The software marked 389 past the limit; manual review confirmed 115 [M, vendor-run]. The rest included misplaced borders, ambiguous cards and near-limit cards, with no breakdown, so 274 is not a clean false-alarm count. It still shows automatic "outside" results need visible lines. It used PSA scans, not phone photos. All rights reserved; do not reuse. [Report](https://www.centeringcheck.com/report)
- **GemSnipe data** (`rrh1441/pokemon-card-centering-measurements`). 320 eBay photos, 302 cards; 48.1% within 55/45 and 89.7% within 60/40. Cards were pre-picked and there is no physical ground truth, so it cannot measure error. README says CC-BY-4.0, while GitHub labels the licence "Other"; check the file. That does not license the eBay photos. [Repo](https://github.com/rrh1441/pokemon-card-centering-measurements)
- **TCG-AI preprint, University of Hull.** Robot-held 6000 x 4000 camera with controlled lights; detects the card, flattens to 640 x 890, scans the border by colour. Its validated path uses printed ArUco markers. It gives **no centering error against a physical measurement**. It says a region classifier learned centering poorly. CC BY 4.0; dataset not public. The posted PDF still contains reviewer-edit comments. [Paper](https://www.researchsquare.com/article/rs-8098898/v1)
- **Kiradex code review.** Flattens to 800 px, 31 scans per side, takes the median, refuses when scans disagree. Its "good to about a point" is a code comment, untested on photos. [Review](https://blakecrosley.com/blog/how-card-centering-is-judged)
- **Lens distortion.** Ten phone cameras averaged 5-28 px of distortion across the image; iPhone 12 was 17 px, iPhone 13 wide 5 px [M]. Whether our capture path corrects this is unknown. Keep the card central and measure locally. [Study](https://www.mdpi.com/1424-8220/24/22/7311)

### Open-source code
| Repo | Use | Licence |
|---|---|---|
| [gottasellemall69/card-centering-calculator](https://github.com/gottasellemall69/card-centering-calculator) | OpenCV.js outline, flattening, manual guides | None found: do not copy |
| [crimsonthinker/psa_pokemon_cards](https://github.com/crimsonthinker/psa_pokemon_cards) | 2021 grade model; self-reported average gap about 0.5 grade | None found: do not copy |
| [maansinghsidhu/slab-gauge](https://github.com/maansinghsidhu/slab-gauge) | Manual line alignment and tilt correction | MIT per GitHub; code not reviewed |
| [Lirikana/CardCenteringTool](https://github.com/Lirikana/CardCenteringTool) | Not reviewed | AGPL-3.0: avoid in our app |

We need no third-party card code. OpenCV is already in the backend.

### Problems in our current code [C]
- `_edge_cards` uses `cv2.minAreaRect`: always a rectangle, never a perspective quadrilateral.
- It detects at a 1400 px long side with thickened edges. Widening both borders equally pulls ratios toward 50/50, which is the unsafe direction.
- `warp_card` outputs 10 px/mm, so one pixel is 0.1 mm.
- **Capture is too small.** Single-card scans request HD (1280 x 720) on iPhone and Full HD on Android (`raw-scanner-capture-surface.tsx`, `usePhotoOutput`). If the card fills 70% of a 720 px width, that is about 8 px/mm, so 0.1 mm is under one pixel [A]. The check needs its own high-resolution capture mode; page mode already requests 4K.
- The scanner can lock to the ultra-wide macro lens. That suits identification but needs separate testing for measurement.

## 4. Corner and edge whitening

### Colour check or vision model?
| Approach | Good for | Weakness | Evidence |
|---|---|---|---|
| Colour check on the blue Pokemon back | Cheap, repeatable, exact location, explainable | Glare, pale table, white balance, print variation. Not for white-bordered or full-art fronts | TCG-AI samples each photo's own blue and white, then checks 3 mm corners and edge strips. Demonstrated on examples; no separate precision or recall |
| Trained corner classifier | Best measured result | Needs labelled data | 593 sports cards, 4,744 corners, 1200 dpi scans: 83% accuracy, 17% missed, 9% false flags [M]. [Paper, CC BY](https://researchonline.ljmu.ac.uk/id/eprint/25294/) |
| General vision model | Describing a close-up, rejecting glare or dirt | Inconsistent; can miss or invent wear | One Rectifi photo: three models all missed two of three marks [vendor-run]. On an older industrial benchmark GPT-4o averaged 74.9% [M]. [Test](https://getrectifi.com/blog/can-ai-grade-a-card-from-one-photo), [benchmark](https://arxiv.org/abs/2410.09453) |

### Recommended method
1. Start with **Pokemon backs only**. Flatten, then cut 4 corners and 4 edge strips at native resolution.
2. Learn the blue from that same photo. Compare in a lightness/colour space such as Lab, against nearby border rather than one fixed blue.
3. Mark connected pale areas touching the cut edge. Ignore a thin uniform rim, which is often light on the cut paper.
4. Require the mark in 2 photos with slightly different light. A mark that moves with the light is glare.
5. Optionally send only the marked crops to a vision model: "wear, glare, dirt or unclear?" It must not add a grade.
6. Show each close-up: "Possible whitening, top left. Check it in hand."
7. If nothing is found: "We didn't spot whitening in these photos." Never "clean".

**Expected error:** unknown on phones. Plan for no better than the scanner study: about 17% missed and 9% false flags *per corner*. That matters: 9% per corner across four corners could falsely flag about 31% of clean backs if errors were independent [A]. **The plan's 10% false-flag limit must be stated per card.**

At 15 px/mm a 0.2 mm speck is about 3 px. Tiny whitening needs close-ups. Try the full-back photo first, then test four optional corner close-ups.

## 5. Surface scratches

- **Why one photo fails.** A scratch redirects light, so it appears only at some angles. In Rectifi's examples a scratch on a Raikou back showed in 1 of 9 photos [vendor-run]. [Explanation](https://getrectifi.com/blog/introducing-condition-scan)
- **Lighting needed.** One small, bright, movable light at a low angle, in a dim room, swept left-right then top-bottom. Soft, even light is right for centering and whitening but hides scratches.
- **Controlled version.** Fixed camera, 8 lights around the item, one photo each. A lab study of 36 textured materials claims every scratch was captured, but its tables are internally inconsistent and it tested no cards. [Study](https://mdpi.com/2076-3417/14/17/7812)
- **Holo risk.** Foil and texture also change with angle. A simple bright-line detector would flag them.
- **Recommendation.** First release: a 20-second lamp guide, where the person marks "I saw a line" or "I didn't". Later experiment: a short video or 8-9 stills with a fixed phone and moving lamp, aligned to the card, looking for thin lines that appear in few frames. No reliable error estimate exists for phones.
- The phone's own flash moves with the camera and often makes one hot spot. Not a replacement for a side lamp.

## 6. Failure cases

| Case | Fix | Otherwise say |
|---|---|---|
| Tilted phone | Level guide; four-corner correction; retake above about 10 degrees (tune in test) | "Hold the phone flatter over the card." |
| Lens bend | Main lens, card central, local measurement | Retake if edges stay bent |
| Curled card | Measure both edges locally. Bow of 2 mm with 5 degrees of tilt could cost about 3.6 points if only corners are used [A] | "This card is curved, so we can't measure it well." |
| Penny sleeve | Ask to remove it. A sleeve edge mistaken for the card, with 3 mm of slack on one side, turns 50/50 into about 69/31 [A] | "Take it out of the sleeve to measure." |
| Toploader or slab | Allow a rough look only if both real card edges are visible | "The case hides the card's edges." |
| Full-art or borderless front | No universal frame exists. Offer the back | "This card has no border to measure on the front." |
| Border present but artwork crosses it | Template by layout; measure unbroken parts | Report only the measurable direction |
| Uneven frame by design | Set templates. The blog measured a deep left strip on e-Card sets and text inside newer bottom borders | "Top and bottom can't be measured on this set." |
| Tapered or tilted print | Report typical and worst point | "The border is uneven." |
| Glare on an edge | Ask to move the light; compare frames | "Glare is covering the left edge." |
| Table matches card | Contrast check before the shutter | "Try a darker surface." |
| White or silver border | Dark surface; colour plus brightness edge | Retake |
| Dirt, lint, pale cut rim | Second light angle; close-up | "Unclear. Check this spot." |
| Miscut, die-cut, non-standard size | Check shape against 63 x 88 mm proportions | "This card's shape isn't supported." |
| Result close to 55/45 | Show a range; never pass or fail inside the error band | "Too close to call." |

## 7. Accuracy tests

**Return On Rips, 30 cards against TAG.** I read the published per-card table, without running its page. By hand calculation:

| Method | Average miss, grade points |
|---|---|
| Always answer 9 | **0.35** |
| Digital Grading Co | 0.42 |
| HoloDex | 0.45 |

The two best apps did worse than always saying 9. The set is narrow (18 of 30 were TAG 9), so it shows a weak test as well as weak apps. It tests grades, not centering or defects. [Data](https://pokemon-grading-summary.netlify.app)

**Others beyond that test:**
- **TCGTalk on Digital Grading Co.** 21 community PSA cards, all within one grade; but one card scanned six times gave one failure and five scores from 6 to 10. Self-selected, and the article contradicts itself on exact matches. [Article](https://tcgtalk.com/guides/digital-grading-company-review)
- **Rectifi on AI centering.** Four models, 12 angled photos, five tries each. On one card, 10 of 20 answers were inside 55/45 and 10 outside. Rectifi reports three consistent runs on two cards, confirmed by scans [vendor-run, tiny]. The page was only partly readable. [Article](https://getrectifi.com/blog/can-ai-judge-card-centering-from-a-listing-photo)
- **PreGradeCards** claims 10,000 cards, 89% within one grade and 99.2% centering. Vendor-run, method not described, figures vary between pages. Disregard. [Page](https://pregradecards.com/research/ai-accuracy-study)
- **Nothing independent found** for Rectifi, Card Centering Calculator, ZeroPop or CardGrade.

## 8. Recommended flow for us

1. From a card we have already identified: "Check centering". We know the layout, so say **before the camera opens** if the front cannot be measured.
2. "Take it out of the sleeve. Lay it flat on a plain, darker surface."
3. Front photo: outline, level, one live tip at a time, automatic shutter with a manual button.
4. Straightened card with lines and two numbers. Actions: **Looks right**, **Adjust lines**, **Retake**.
5. "Add the back" is optional. It gives back centering and, later, whitening.
6. Result, in facts: "Front 57/43, give or take 2. PSA's published front limit for a 10 is about 55/45."

| Worse direction, if error proves to be 2 points | Wording |
|---|---|
| 53/47 or better | Inside the published limit |
| Between 53/47 and 57/43 | Too close to call |
| 57/43 or worse | Outside the published limit |

Always add: "Centering only. Corners, edges and surface not checked." PSA's page returned 403, so I stopped; confirm the limit by hand before launch. CardGrade lists 55/45 front and 75/25 back, checked October 2026.

## 9. Changes to the plan

1. WP2: add a new edge-refinement step; do not rely on `find_photo_cards` and `warp_card` for measurement.
2. Test each card 3 times on 2 phones, including one Android, plus deliberate 5 and 10 degree tilts. 20-30 cards can reject a bad method but cannot prove 90%: 27 of 30 gives a 95% range of roughly 74-97%.
3. Replace "never looks good when worse than 60/40" with "never *inside the limit* when truth is worse than 55/45".
4. Add a repeatability bar: 3 photos within 2 points, on at least 90% of cards.
5. Score whitening per card and per corner, with misses and false flags separately.
6. Remove "Probably not a 10" and the `probably_not_ten` outcome.

## 10. Open questions

1. What error do we actually get, by phone, border width and era?
2. Can a separate high-resolution mode deliver sharp, distortion-corrected photos on iPhone and Android at acceptable speed?
3. Is the main lens at 20 cm sharp enough, or does the ultra-wide win despite more distortion?
4. Which sets need special frame templates? Catalog images may not match physical cards.
5. How does each grader judge a front with no frame? I found no official statement.
6. Can a full-back photo show small whitening, or are four close-ups needed? Will people take them?
7. Who labels whitening truth? Two people should label independently.
8. Can people do the lamp check correctly without help?
9. Patents: several US patents cover automated card grading, including corner colour analysis ([example](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10146841)). I did not assess them; get legal advice before the whitening work.

## 11. Limits of this research

- Stopped after refusals: PSA (403), Roboflow Universe (403), ZeroPop's site and MasterGrade (429), one Apple forum page (429). ZeroPop details come from its App Store listing.
- HoloDex's site returned no text. Its grading steps are therefore incomplete.
- Web pages were read through a summarising tool, except the two papers, the 30-card data and the GitHub READMEs. Check wording before quoting.
- A geometry simulation, combined in one script with evaluating the fetched 30-card data, was blocked by the automatic permission check and did not run. Geometry figures here are hand arithmetic; no detector was tested.


---

# Part: Grading standards

# Official centering limits by grader

Read date for every page below: 2026-12-30, unless a "source's own read date" is given.
All ratios are the LARGER border's share / smaller share, on the worse axis.

## Answer on PSA 10

The current published front limit is about 55/45, not a 55/45-to-60/40 range. The back limit is 75/25. Confidence: high on the number, medium on its history. I could NOT read PSA's page (HTTP 403, one try, then stopped). This rests on independent third parties that report reading it in Sep-Nov 2026.

Why the sources disagreed: both versions were real, at different times.
- 1996 PSA article (via blakecrosley.com): grade 10 was a range, 55/45 to 60/40; 9 was 60/40 to 65/35; 8 was 65/35 to 70/30.
- 29 Jan 2025: collectors on Elite Fourum noticed the page now gave 55/45 only, and posted the earlier range wording. https://www.elitefourum.com/t/psa-grading-standard-updated/52609
- The 9 and 8 likewise moved to the strict end of their old ranges (60/40 and 65/35).
- PSA made no press release that I could find. Cardhound Vintage (3 Mar 2025) and Cardlines (12 Feb 2025) report the Collectors CEO, Nat Turner, saying day-to-day grading did not change. That is secondhand (screenshots, forum reply). Cardlines also mentions a PSA post on X; I did not find the post.
- No further 2026 change to PSA's limits turned up. This is absence of evidence, not proof.
- Cardlines has the before/after wording reversed in places, so do not use it for the numbers.

## Limits

Source type: OFFICIAL = I read the grader's own page. SECONDARY = a third party reports the grader's page.
Exact wording: only the PSA 10 row carries a verbatim quote, because of a copyright limit on quoting web pages. Other rows are close paraphrases; follow the URL for exact text.

| Grader | Grade | Front | Back | Wording | Source | Type | Confidence |
|---|---|---|---|---|---|---|---|
| PSA | 10 | 55/45 | 75/25 | "a tolerance not to exceed approximately 55/45 percent on the front" (PSA, as quoted by [1]) | [1], [2] | SECONDARY | High |
| PSA | 9 | 60/40 | 90/10 | Approximately, or better | [1], [2] | SECONDARY | High |
| PSA | 8 | 65/35 | 90/10 | Approximately, or better | [1], [2] | SECONDARY | High |
| CGC | Pristine 10 | 50/50 | none stated | States 50/50 flatly | [3] | OFFICIAL | High |
| CGC | Gem Mint 10 | 55/45 | 75/25 | Not to exceed; "approximately" on the front | [3] | OFFICIAL | High |
| CGC | 9 | 60/40 | 90/10 | Must be, or better | [3] | OFFICIAL | High |
| CGC | 8 | 65/35 | none stated | Must be, or better | [3] | OFFICIAL | High |
| BGS | Pristine 10 | 50/50 both ways | 55/45 (CONFLICT: 60/40) | All around on the front | [4], [2] | SECONDARY | Front high, back medium |
| BGS | 9.5 | 50/50 one way, 55/45 other | 60/40 | One axis each | [4], [2] | SECONDARY | Medium-high |
| BGS | 9 | 55/45 both ways | 70/30 | Both ways | [4], [2] | SECONDARY | Medium-high |
| BGS | 8 | 60/40 both ways | 80/20 | Both ways, or better | [4], [2] | SECONDARY | Medium-high |
| TAG | Pristine 10 | 51/49 | TCG 52/48, sports 54.5/45.5 | Approximate tolerance | [2], [5] | SECONDARY today | High |
| TAG | 10 | 55/45 | TCG 65/35, sports 70/30 | Approximate tolerance | [2], [5] | SECONDARY today | High |
| TAG | 9 | 60/40 | TCG 75/25, sports 90/10 | Approximate tolerance | [2], [5] | SECONDARY today | High |
| TAG | 8 | 65/35 | TCG 95/5, sports no ratio | Approximate tolerance | [2], [5] | SECONDARY today | High |
| SGC | Pristine 10 | 50/50 | not published | Or better | [2] | SECONDARY | Medium |
| SGC | Gem Mint 10 | 55/45 | not published | Or better | [2] | SECONDARY | Medium-high |
| SGC | 9 | 60/40 | not published | Or better | [2] | SECONDARY | Medium-high |
| SGC | 8 | 65/35 | not published | Or better | [2] | SECONDARY | Medium |

[1] https://www.cardcenteringcalculator.com/articles/psa-centering-standards (vendor; quotes PSA's page)
[2] https://blakecrosley.com/blog/how-card-centering-is-judged (source's own read dates: PSA, CGC, SGC, TAG 4 Oct 2026; Beckett from a 3 May 2026 archive copy)
[3] https://www.cgccards.com/card-grading/grading-scale/ (no page date)
[4] https://www.binder-ai.com/guides/bgs-centering-requirements (updated 18 Oct 2026; says it checked Beckett in Oct 2026)
[5] docs/competitor-research-centering-grading-collecting-2026-09-09.md section 0, our own read of TAG's rubric on 9 Sep 2026

## What I could not read

| Site | Result |
|---|---|
| psacard.com/gradingstandards | 403. Stopped. |
| beckett.com/grading | 403. Stopped. [2] says the site was offline after a 2 Oct 2026 security notice. |
| gosgc.com | 403. Stopped. Our URL was also wrong: [2] cites gosgc.com/card-grading/scale. |
| taggrading.com/pages/rubric | Now redirects to /pages/scale, which lists no centering limits. Its criteria section shows a password prompt; I did not try to get past it. TAG figures could therefore change without us seeing it. |

## Unresolved conflicts

1. BGS Pristine back: 55/45 on the standards page (our September read, and [4]) versus 60/40 on the older scale page ([2], [4]). Use 55/45, the stricter.
2. BGS 9.5 front: some vendor tables flatten it to 55/45 both ways. Two sources that describe Beckett's page say one axis must be 50/50.
3. SGC back: vendors list 55/45, 60/40 and 75/25. [2] says SGC publishes no back figure. Do not show an SGC back limit.
4. PSA's 5% leeway: PSA is reported to allow 5% extra on the front for grades 7 and up when eye appeal is good. Its only example is a 9 (65/35 instead of 60/40). Whether a 10 can stretch to 60/40 is not stated. A separate PSA note allows small variances at the grader's discretion.

## Worst point

PSA: yes. Several sources report that PSA defines centering by the most off-center part of the card, and [2] cites a 2005 PSA article saying graders measure from the worst point. So measure several points along each edge and keep the worst, then take the worse axis. A tilted print matters: an average along the edge can hide a failure.
BGS: figures apply to both axes. CGC, SGC and TAG: no worst-point rule found in the text available.

## Full-art and borderless Pokemon cards

No grader was found to publish a method for these. PSA's glossary reportedly defines full bleed but does not say how its centering is judged ([2]).
- Full arts with a thin visible border or frame line: guides say to measure that border as normal. Collector practice, not policy.
- True borderless fronts: guides suggest a fixed printed reference or relying on the back. Also collector practice. The advice conflicts: one guide warns never to reconstruct a border from artwork.
- ACE is reported to publish a method for cards missing ONE border: https://www.cardcenteringcalculator.com/articles/e-reader-and-partial-border-cards
- For the app: if there is no opposite pair of borders, say the front cannot be measured and report the back only.

## How strictly limits are applied

All of this is vendor data, measured from slab images and not independently checked.

| Study | Sample | Finding |
|---|---|---|
| Centering Check, Jul 2026, https://www.centeringcheck.com/report | 10,000 PSA Pokemon slabs; 1,159 PSA 10s under the 2025 limit | 9.0% of those 10s exceed 55/45 by at least 1 point (4.3% clear, 4.7% near the line). No backs exceeded their limit (0 of 4,840). |
| Same study, older 10s | 1,570 PSA 10s | 37% are past 55/45, 20% after allowing 2 points of error; only 0.3% are past 60/40. |
| Rectifi, updated Jul 2026, https://getrectifi.com/blog/psa-centering-2025-topps-chrome | 54 PSA 10s, 50 PSA 9s, Topps Chrome | 93% of 10s pass 55/45 on both axes. So do 56% of 9s. Uses a lenient closer-of-two-references rule. |
| Rectifi, updated Dec 2026, https://getrectifi.com/blog/bgs-centering-subgrade-requirements | 155 BGS slabs | 79% of centering 10s had both front axes within 52/48, so 50/50 behaves like about 52/48. |

Reading these correctly:
- They show how many 10s are past the limit. They do NOT show the chance that a card past the limit gets a 10. Nobody publishes that.
- 56% of the 9s also passed, so good centering does not predict a 10.
- The front is what usually decides; the back rarely does.

## Recommended cutoffs (PSA 10; CGC 10 uses the same limits)

Measured larger share, worst point, worse axis. Margin: 2 points each side of the limit.

| Message | Front | Back | Rule |
|---|---|---|---|
| Looks good | 53.0 or less | 73.0 or less | Both sides must qualify |
| Borderline | over 53.0, up to 57.0 | over 73.0, up to 77.0 | Either side here, neither side worse |
| Probably not a 10 | over 57.0 | over 77.0 | Either side here |

- 53/47 measured could be 55/45 in truth, so it is the last safe pass. 57/43 measured could also be 55/45, so anything above it is past the limit even after error.
- These are my derivation from the limits plus the 2-point margin, not a published standard.
- This assumes 2 points is close to the MAXIMUM error. If it is a typical (one standard deviation) error, widen the band to about 4 points: 51 and 59 on the front. Measure our own error on known cards before fixing the numbers.
- "Probably not" must stay "probably": PSA discretion exists and some 10s are past the limit.
- Scope every message to centering, for example: "Centering looks good for a 10". Corners, edges and surface are not checked.
- Front only photographed: cap the message at the front result and ask for the back. Front not measurable: never say "looks good" for the whole card.
- TAG 10 on TCG cards needs a tighter back: 63 and 67 in place of 73 and 77.
- SGC 10: front cutoffs only.
- BGS 9.5 and any Pristine 10: do not message. A 50/50 requirement is smaller than our error.
- Store the limits as dated data with a source URL, not constants in code. Have a person open PSA's page in a browser once to confirm 55/45 and 75/25 before launch.


---

# Part: Offline centering test

# Can we measure card centering from a photo? Offline test, 2026-12-30

**Short answer: promising, but it did not pass the bar.** Held-out synthetic photos: accurate when it answers (97% within 2 points, both directions), but one dangerous miss in 382, and sleeved cards were refused slightly too often. On 25 real photos it was very repeatable but refused too many. Real accuracy is still unknown: nobody has hand-measured those cards.

Nothing in the app, backend or repo was changed. Code and images: `/private/tmp/claude-501/s/619370107985/scratchpad/gv/centering/`

## Result against the proposed bar (held-out cards, settings frozen first)

| | Bar | No sleeve | Clear sleeve |
|---|---|---|---|
| Bordered test photos | | 600 (30 cards x 20) | 360 (30 x 12) |
| Within 2 points, both directions | 90%+ of measured | **97%** pass | **99%** pass |
| Refused | 20% or less | **15%** pass | **22%** FAIL |
| Truly worse than 60/40, called 55/45 or better | 0 | **1 of 382** FAIL | **0 of 214** pass |

- Even zero misses in 214 only shows the true rate is probably below about 1.8%. For 1 in 382 the 95% upper limit is about 1.5%. Photos of the same card are not independent, so real uncertainty is wider.
- Truly worse than 60/40 but called 60/40 or better (includes "borderline"): 8 of 382 without a sleeve, 2 of 214 with one.
- Truly 55/45 or better but called worse than 60/40: 0 of 52.

## Error by type and condition (held-out)

Error = points on the larger side, each direction counted separately.

| Group | Measured | Median | 90th pct | Card within 2 | Worst |
|---|---|---|---|---|---|
| **No sleeve, all** | 85% | 0.23 | 0.76 | 97% | 16.5 |
| Vintage yellow | 95% | 0.23 | 0.70 | 96% | 16.5 |
| Modern grey | 71% | 0.27 | 0.76 | 98% | 4.2 |
| Art rares, thin border | 88% | 0.20 | 0.76 | 97% | 3.1 |
| Modern yellow (1 card) | 35% | 0.26 | 0.95 | 100% | 1.4 |
| **Sleeve, all** | 78% | 0.23 | 0.80 | 99% | 2.5 |
| Sleeve, modern grey | 64% | 0.26 | 0.86 | 97% | 2.1 |
| Sleeve, art rares | 71% | 0.26 | 0.91 | 100% | 1.8 |
| Sleeve, vintage | 93% | 0.21 | 0.68 | 100% | 1.5 |
| Sleeve, modern yellow (1 card) | 50% | 0.46 | 2.19 | 67% | 2.5 |

No sleeve, by condition:

| Condition | Measured | 90th pct | Card within 2 |
|---|---|---|---|
| Tilt 0-4 / 4-8 / 8-12 degrees | 87 / 82 / 86% | 0.64 / 0.84 / 0.77 | 99 / 98 / 95% |
| Glare / no glare | 84 / 86% | 0.79 / 0.72 | 97 / 97% |
| Card under / over 1600 px tall | 85 / 85% | 0.99 / 0.70 | 94 / 98% |
| Plain colour, wood, cloth | 100 / 96 / 97% | 0.50 / 0.55 / 0.61 | 97 / 100 / 99% |
| Dark, grey, yellowish | 91 / 85 / 91% | 0.85 / 0.98 / 0.84 | 95 / 98 / 95% |
| White | 78% | 0.91 | 94% |
| Marble, playmat | 61 / 57% | 1.00 / 0.56 | 95 / 100% |

The background matters more than tilt or glare.

## What went wrong (overlays viewed)

1. **The dangerous miss: base1-44, true 66.7/33.3, reported 50/50.** It measured the picture window instead of the card. I had seen this type of failure on the tuning cards and tightened a rule; that was not enough. In all 789 measured held-out photos this was the only one where the found "card" was under 90% of the true size. A camera guide plus a minimum card size should catch it, but **that fix has not been tested**.
2. **base2-60 (yellow Pikachu, pale yellow inside a yellow border): 12 of 18 within 2.** It followed the copyright text line instead of the border, off by 3-5 points. The refusal rules did not notice.
3. **Grey border on white or marble:** it followed the shadow edge instead of the card edge, off by 3-4 points.
4. **Colourless grey cards** (white-grey inside a grey border) were refused often. sv3pt5-133 was measured 11 of 20 times.

### Cards I marked as having no full border
- Truly borderless or nearly so (swsh4-188, swsh7-215, xy1-1): wrongly measured 4 of 60 without a sleeve, 1 of 36 with one. It should have refused all of them.
- Broken but partly visible border (sv8pt5-30, swsh7-190): measured 31 of 40 and 13 of 24. Nearly all read about 50/50, which fits the untouched scans, so my "not measurable" label was probably too strict. They have no exact truth and are left out of the accuracy numbers.

## Checks for fooling ourselves

- **Separation:** the measuring code takes only the image. It never sees the card id, true ratio or generator settings. Cards were split before any measuring code ran. Settings were tuned on 29 other bordered cards, then code hashes were saved and still matched after the held-out runs.
- **The rebuild does flatter the result.** To know the ratio exactly I removed the scan's own blurry transition at the inner border. A second held-out set (240 photos) kept it: **measured fell to 74%**, median error rose to 0.48, 90th percentile to 1.13, and 94% were within 2, with 0 of 133 dangerous. Truth there depends on my hand-marked border, good to about 1 point. All 8 photos of base1-2 missed there, which may be my mark rather than the method.
- **Crooked printing breaks coverage.** With the print rotated 0.2-0.6 degrees relative to the cut, only **21% were measured** (38 of 180) and 89% of those were within 2, worst 17.7. Dangerous: 0 of 24, too few to be reassuring. Real cards can have this fault.
- **Helpful assumption:** it expects left+right and top+bottom borders to total about the same. The generator preserves that. Other games or designs may not.
- **Shared layouts:** held-out and tuning cards often use the same frame design, so this does not prove it works on new designs.
- **Synthetic photos are easier than real ones.** They have no bent cards, real foil shine, worn edges, fingers, lens softness or phone sharpening. The source scans are only 600-734 px wide.

## Real photos (25 raw cards already on this Mac)

No hand measurement exists, so this shows coverage and repeatability, **not accuracy**.

| Group | Measured |
|---|---|
| Bare, near overhead, wood table | 11 of 16 |
| Bare, clearly tilted | 1 of 3 |
| Sleeved or in a case | 2 of 6 |
| **All** | **14 of 25** |

- **Repeatability:** each photo was re-run with two small crops, a resize, a 2-degree turn and heavier JPEG. When measured, answers agreed within **0.5 points at worst**, typically 0.14.
- **The refusal decision is not stable:** 10 of 25 photos switched between measured and refused across those versions.
- These are edits of one photo. Two separate photos of the same card were not tested and would be harder.
- I zoomed in on 8 measured photos at two points per side. The lines sat on the visible edges at nearly every point.
- Even the easy group was refused 31% of the time, above the 20% bar. Several refused photos had lines that looked right, so coverage may improve with safer rules, but that needs hand-measured truth first.
- The photos stayed on this Mac. Crops of them are in `real0-2.png` and `realzoom.png` in the folder above; keep those private.

## If the person drags the lines

Each line is off by a random amount up to the size shown. Assumes perfect flattening.

| Placement error | Card 630 px wide: 90th pct / card within 2 | Card 1008 px wide: 90th pct / card within 2 |
|---|---|---|
| up to 1 px | 2.2 / 76% | 1.4 / 97% |
| up to 2 px | 4.3 / 32% | 2.7 / 60% |
| up to 3 px | 6.4 / 17% | 4.0 / 35% |

Dangerous misses were 0 to 88 in 14,400, worst at 3 px on the small image. The existing flattening helper outputs 630 px, which is **too small**: one pixel is about 2 points on a modern border. Dragging needs 1008 px or more plus a zoom loupe. It is best for fixing an obviously wrong line, not as the main measurement.

## Recommendation

**Do not build the feature yet, but the idea is worth the next test.**

1. Hand-measure 20-30 real cards, some clearly off-centre, with two separate photos each.
2. Fix the picture-window mistake and the text-line mistake, then test on new cards. These held-out cards are now used up.
3. If it ships: plain contrasting background, card filling a guide, no sleeve. Show the lines so a wrong one is obvious. Treat 55-60 as "borderline".

## How it works
Find card-shaped outlines (`find_photo_cards` plus extra outline search), flatten at 16 px per mm, find long straight lines on each side, choose the outer and inner lines that agree across all four sides, flatten again, measure. It refuses for unclear lines, two plausible answers, mismatched border totals, wrong shape, uneven borders, or an edge that blends into the background. Median time was 1.2 seconds per photo on this Mac when not overloaded.

68 card scans: 59 bordered (29 tuning, 30 held-out) and 9 marked as no full border. Overlays: `/private/tmp/claude-501/s/619370107985/scratchpad/gv/centering/overview.png` (top row good, bottom row bad).

