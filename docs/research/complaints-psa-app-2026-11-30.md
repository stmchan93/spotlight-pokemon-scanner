# PSA app: user complaints and what Ekalight could build (2026-11-30)

App: **"PSA: Card Tracking & Grading"** by Collectors Universe (it was "PSA: Card Scanner & Grading" / "PSA Cert Verification"). iOS id 996239729, Android `com.psacard.certverification`.

## Bottom line

- **Most of the anger is about the app itself, and much of it is recent.** On Sept 23, 2026 PSA rebuilt the app around "Collection" (v8.0). Over the next eight weeks, logins, the scanner and the camera broke, and some daily tools were removed: grade-specific sold comps, pop and gem rate, links to the actual sales, bulk scan, the submission tier info, and other graders in the collection. In the written reviews we sampled, the average rating fell from 3.73 before the rebuild to 3.34 after it.
- **Complaints about PSA the company are fewer but deeper.** They cover slow and missed turnaround, fee rises and minimums, grades nobody explains, damaged or lost cards, support you can't reach, and lowball Vault offers. People who write these say they are leaving ("I'm going to Beckett", "go with TAG", "switching to CGC").
- **What users love** is a free scanner that shows price at every grade, pop and recent sales; cert lookup; seeing the grading order inside the app with the grade reveal; and no paywall.
- **Biggest opportunities for Ekalight** are honest, dated grading-cost planning across graders; tracking a submission and its turnaround after it's sent; a reliable scanner whose comps are grade-specific; a multi-grader collection that includes TAG; and bulk entry.

## Sample and method (read first)

| Source | Reviews pulled | Last 12 months (2025-12-01 → 2026-11-30) | 1–3★ in window |
|---|---|---|---|
| Google Play (batchexecute, newest first, 6 pages) | 900 (2022-01 → 2026-11-28) | **416** | **165** |
| App Store US (customer-review RSS) | 144 unique | **117** | **36** |
| **Total** | 1,044 | **533** | **201** |

- **Store ratings today:** iOS **4.83★ from 66,257 ratings** (v8.4.0, Nov 21 2026). Google Play **4.79★ from 11,685 ratings** (updated Nov 20 2026). Written reviews skew much more negative than the star average: 38% of the 533 sampled reviews are 1–3★. Many 5★ ratings come from the in-app prompt, and those carry little or no text.
- **The App Store RSS was unreliable.** Most pages (us/gb, `mostRecent` and `mostHelpful`, JSON and XML, with retries) came back as empty feeds. Only about three pages loaded, so iOS has fewer reviews than Android (117 vs 416). The Android sample therefore drives the cluster ranking.
- **How reviews were clustered:** keyword rules (multi-label, so one review can count in several clusters), then hand-checked against the full text. All 201 negatives were read. Counts are approximate (±a few per cluster), and 25 negatives were too vague to classify ("Trash", "doesn't work").
- **What was not covered:** Reddit (blocked in earlier research), Collectors Universe forum threads about the app, and Trustpilot or BBB. Two news sites (Sports Collectors Daily, Bleacher Nation) returned 403. Facts about PSA's own changes come from SI, Heavy and cardgrade.io coverage, not from PSA's primary pages.

## What the app does (store listing, Nov 2026)

- **Scan and price:** identify a sports or TCG card by photo and see prices at every grade, pop, and recent sales.
- **Collection:** track graded slabs (PSA plus SGC, BGS, BVG, CSG, CGC) and, since Sept 23, raw cards. It shows value over time, top gainers, and folders that can be shared as public links. You can hide your numbers.
- **Verify certs:** scan the slab label or QR code to see cert details.
- **Slab Studio:** enhances card and slab photos.
- **Submit for grading:** build an order in the app, track its progress, then reveal grades with an interactive animation.
- **Sell:** list on eBay through the PSA eBay store from a grading order or the Vault; accept zero-fee "PSA Partner Offers"; vault cards for storage.

## PSA in 2026: company changes that drive the complaints

| Date | Change | Source |
|---|---|---|
| Feb 10 | Every tier went up about $5 (Value Bulk $21.99→$24.99, Regular $74.99→$79.99). | PSA submission-updates page; Collectors Universe forum (in `docs/monetization-niche-research-2026-11-29.md`) |
| ~May | Bulk TCG: users report a **50-card minimum at $25/card** (was 20 at $15). | Play review 2026-05-26 (user claim, not verified) |
| May | #NoPSAMay boycott. | thecardshopfinder.com |
| Jun 2 | **Value tiers paused**; backlog 10–14M cards. | iCv2, SI |
| Jul 28 → Nov 17 | Backlog 12.4M → 9.9M (Sep 8) → 7.2M (Oct 20) → **6.1M (Nov 17)**. Target to fully reopen Value Bulk is about 5M. | cardgrade.io tracker summary (updated Nov 28) |
| Sep 14 | New **Standard $59.99** tier. | Sports Collectors Daily |
| **Sep 23** | **App rebuild (v8.0):** raw cards in Collection, folders, portfolio chart. The complaint spike starts here. | Heavy (Sep 23); app release notes |
| Oct 28–29 | **Value reopens at $39.99** (90–100 business days, $500 cap). **Standard cut to 70–80 days, Priority to 50–60.** | SI (Oct 28); cardgrade.io |
| Oct 2026 | Industry record month: 3.87M cards graded (PSA 2.79M, CGC 966k, SGC 55k, TAG 53k). | GemRate via cardgrade.io |
| Nov 21 | App v8.4.0. Users say bulk scan and eBay sales links were removed. | App Store / Play reviews |

Prices of other graders (cardgrade.io, Nov): CGC Bulk $17 (150 working days, 25-card minimum), CGC Economy $20 (90 days), TAG Value $29.95 (about 90 days, 10-card minimum, opens only when capacity allows), SGC $50 (40+ days), BGS Express $79.95 (about 15 days).

> **Ekalight fee-file check:** `backend/data/grading_fees.json` (as of 2026-11-21) does not list PSA **Value $39.99**, which reopened Oct 29. It also still shows PSA **Standard at 90–100 / Priority at 70–80** days, against 70–80 / 50–60 reported since Oct 28. That means the "Worth grading?" and "Compare graders" math may use a higher fee and a longer wait than PSA's real cheapest tier. Verify on psacard.com before editing.

## Negative clusters, ranked

Share = share of the **201** 1–3★ reviews in the window (multi-label). In total, **~123 (61%)** negatives touch the app and **~71 (35%)** touch the company. 104 of the 201 negatives fall after Sept 23 (about 10 weeks), against 97 in the prior 9.5 months.

### A. App complaints

**A1. Scanner or camera broken: "something went wrong", black screen, QR not reading. About 42 (21%).**
Almost all of these come after the rebuild (Sept 21–Oct 16), on both platforms but mostly Android.
- "the app since updating doesn't scan cards just gives an error message saying something went wrong. uninstalled and reinstalled three times like their support people said to do. No luck." (Play, 2026-10-08)
- "Since new update, scanning QR codes on cards is not functional." (App Store, 2026-09-24)
- "I use to be able to scan just the QR code on the back on but now it forces you to do front and back and comes up with an error every time… before the update I wasn't asked to share my location" (App Store, 2026-10-21, later marked fixed)
- *Opportunity for Ekalight:* we already have a reliable raw scanner and a slab lane (cert-first). Market slab scanning as **one tap with no login, no location and no front-and-back**, and a cert lookup that works offline from the label OCR. Keep a scanner reliability dashboard so we never ship a release that breaks the scanner like v8.0 did.

**A2. Post-update breakage and "please roll back" (Sept 23 to Nov 25). About 39 (19%).**
- "collections broken for multiple days on both platforms, please stop vibe coding" (Play, 2026-10-07)
- "Update killed the App!! Second update destroyed it even further!!… We just want an app to see what the value of cards are to know if we want to sell or get graded." (Play, 2026-11-24)
- "Latest version is the worst, the most unintuitive design. Please revert to previous stable." (App Store, 2026-09-28)
- *Opportunity for Ekalight:* this is process, not a feature. Stage releases (we already do staging OTA, then prod) and never remove a daily-use tool without warning. The quote "we just want … value … to know if we want to sell or get graded" is our exact pitch.

**A3. Login, sign-in loops, 2FA and verification codes. About 37 (18%).**
This runs all year (Jan–Nov). Non-US phone numbers fail, Google sign-in on Android fails, and verification codes never arrive.
- "With the current version I can't log in due to the multiple authentication required because it will not recognise my UK mobile number." (Play, 2026-10-14)
- "it will not send me an email verification code… I have several graded cards and cards that I would like to know if they are worth grading, but I can't even do that" (App Store, 2026-10-27)
- "when I put in a support ticket, the AI bot/agent never bothered to connect me to to real person" (Play, 2026-07-29)
- *Opportunity for Ekalight:* scan and price with **no account at all**; guest mode already exists. Ask for sign-in only when the user saves. Sell this as "check what it's worth in 3 seconds, no sign-up".

**A4. Slow, crashing, freezing, won't load. About 23 (11%).**
- "Extremely slow to look up certifications. Used to take a couple seconds now it just spins. Probably closer to 30 seconds." (App Store, 2026-10-29)
- "Ever since the changes, Nothing but glitching and freezing. I close and re-open this app 15+ Times a day now!" (Play, 2026-10-14)
- "Whenever I scan the card, it takes a while to load like the estimated price… I just want to figure out the estimated price." (App Store, 2026-11-01)
- *Opportunity for Ekalight:* show the price first and load the rest progressively. Our catalog and PDP performance work applies directly.

**A5. Removed features: grade-specific comps, pop and gem rate, links to sales, bulk scan, tier info, other graders. About 16 (8%), but these are the most detailed reviews and come from power users.**
- "After today's update, you can longer see the past sales for specific PSA grades making the app pretty much useless." (Play, 2026-09-24)
- "The most recent update removed the ability to bulk scan/upload cards. This has made scanning any amount of cards greater than 1 tedious" (App Store, 2026-11-28)
- "Gem Rate % Removed. After the update they removed it." (App Store, 2026-09-29)
- "you guys removed the submission tier info from the app… This should be front and center especially with the changes to tiers" (Play 4★, 2026-10-28)
- "I used to be able to add cards from Other grading companies… I'm switching to CGC." (App Store, 2026-10-31)
- *Opportunity for Ekalight:* on the card page, show **sold comps per grade and per grader** (already partly built via the PPT/Scrydex graded comps), with **pop and gem rate**, links to each sale, and a **live dated tier table**. Our multi-card binder and tray scan is the "bulk scan" PSA just dropped.

**A6. Wrong card ID, catalog gaps, missing images. About 10 (5%).**
- "scanned a lebron James card said it was some random football player" (Play, 2026-01-17)
- "5 cards scanned, zero in database. All current players, sets 1,2 years old" (Play, 2026-06-09)
- "Need an option to select a stock photo or upload your own… missing photos for about 30% of my cards, which are all psa slabed cards" (Play 4★, 2026-09-24)
- *Note:* PSA's scanner accuracy is *praised* far more than criticized ("PSA gets my card right every time", App Store 2026-09-21; earlier research found Collectr users benchmarking against it). This is not a weakness to attack head-on for Pokémon.
- *Opportunity for Ekalight:* allow user photos on collection items, including slabs. Keep the "wrong card" fix to one tap.

**A7. Redirects to the web, and submission and payment UX. About 7 (3.5%).**
- "why can't I save my current cart filled with 50 cards and submit a separate one?… now I have to erase all 50 cards" (Play, 2026-10-07)
- "u cant print anything from a cell fone… now my submission is gonna expire" (Play, 2026-02-23)
- "need a way to manage payment methods/cards on a per order basis within the app" (Play 4★, 2025-12-16)
- *Opportunity for Ekalight:* allow **several draft submissions** (per grader and tier) in the planned Submission list, plus a printable and shareable packing list (PDF or share sheet).

**A8. Collection and folder UX. About 4 (2%), with more in 4–5★ wishes.**
- "it needs the ability to search for a key word and then select all… it needs the ability to add more than 25 cards at a time" (App Store 3★, 2026-10-13)
- "Why introduce a collection feature that includes all of your SOLD cards?" (App Store 3★, 2026-10-22)
- "they dont include some other grading companies, like TAG… I have mostly TAG graded cards" (Play 3★, 2026-09-24)

### B. Company complaints (PSA as a grader and marketplace)

**B1. Fees, price rises, minimums, surprise upcharges. About 17 (8.5%).**
- "There is now a minimum of 50 cards for a bulk tcg order, and the new cost is $25 a card. used to be 15$, 20 card minimum… youre forced into a $1500 dollar order" (Play, 2026-05-26)
- "Paid my initial payment and after grading charged me more. All of this to receive a grading of 8." (Play, 2026-02-10)
- "Now that the app works it reminds you everyday that NOT ONE PSA 10 is worth more than the cost to grade the card" (Play 3★, 2026-11-28)
- "Say I submit 10 cards for grading, Do I pay a one time fee of 79.99 for all 10 cards, or is that 79.99 for EACH card" (Play, 2026-06-22)
- *Opportunity for Ekalight:* **a cost planner before you ship.** It would cover per-card fee by tier, the minimum-order warning, the declared-value upcharge risk when a card grades high, shipping, and the break-even grade. This already exists in part ("Worth grading?" and the Submission list warnings in `docs/grading-agent-plan-2026-11-29.md`); the upcharge risk line and the fee-explainer copy are the new pieces.

**B2. Turnaround, missed dates, backlog. About 16 (8%).**
- "Sent in 2 cards 30-40 day turnaround. Randomly went to check and they increased it to 50-60 days… then 60-70. That day came and went as well. No email no discount nothing." (App Store 2★, 2026-09-15)
- "I paid extra for fast grading! But wasted my money! The deadline was today and it's still proceeding!" (App Store, 2026-09-01)
- "what the app really needs instead of fake dollar amounts and collection value, is how much something might be worth after waiting eight months for PSA to grade it." (Play, 2026-09-24)
- "I wish they would add a time stamp on each step of the process." (Play 4★, 2026-01-08)
- *Opportunity for Ekalight:* **track a submission after it's sent.** Record the sent date, tier and promised window, then show a "day 47 of 70–80" line, a missed-deadline alert, and a link to PSA's backlog tracker. Add a **price-at-return** view: what the card was worth on the day it was sent versus now, which answers "worth after waiting eight months". v1 stops at "Mark as sent", so this is the natural v2.

**B3. Grading inconsistency, unfair grades, no explanation. About 16 (8%).**
- "The grading lacks any communication for the results. I wasn't looking for a 5 page forensic analysis, but at least 15 words that give some clue as to why" (Play 2★, 2026-02-20)
- "that's the the third time that Japanese Rayquaza… was graded different each time" (Play, 2025-12-12)
- "I submitted a card that received a PSA 9, with the explanation being Top to Bottom centering… still falls within PSA's stated 55/45" (Play, 2026-03-22)
- *Opportunity for Ekalight:* a **pre-ship check** ("Check before sending" list plus a centering measurement against each grader's published thresholds) and a **post-grade "why" log** where the user records the grade, and the app compares it against their pre-ship photos and centering. Don't predict grades; users distrust AI graders.

**B4. Customer service and communication. About 13 (6.5%).**
- "I spend days and hours on the phone… its been near 1 month they have no idea of my submittion… my package has been at thier facility for weeks." (Play, 2026-11-10)
- "the customer service portion gets stuck in a loop of making me sign in" (Play, 2026-09-28)
- *Opportunity for Ekalight:* we can't fix PSA support. We can keep **proof per card**: dated photos of front and back, condition and centering at send time, and the order number. That record helps with disputes and insurance claims (see B5).

**B5. Cards damaged, lost or swapped. About 12 (6%).**
- "my most expensive card they had bent the corner and graded it a 3. went thru insurance they said get bent! I have pictures of the cards too in pristine condition." (Play, 2026-01-01)
- "had 1 card LOST for over 2 months. it ended losing a lot of value by the time they found it" (Play 3★, 2026-03-11)
- "Beware of sending cards in that look flawless and then getting them back with damage that was clearly not there when you submitted." (App Store 2★, 2026-09-15)
- *Opportunity for Ekalight:* a **pre-ship condition snapshot**: capture high-resolution front and back with a timestamp when a card is added to a submission, and export it as a PDF "evidence pack". We already capture 4K stills in the scanner.

**B6. Vault, selling, offers and payouts. About 12 (6%).**
- "Vaulted cards often get offers. When you click on the offer which then says 'offer expired', PSA then lowballs with a very low offer." (Play, 2026-03-14)
- "Any payout that you accept from them goes through Stripe, so be ready to give up a lot of personal data" (Play, 2026-06-02)
- "To get paid takes weeks and still haven't paid me for a card sold 6 weeks ago." (App Store 3★, 2026-10-20)
- *Opportunity for Ekalight:* a **"is this offer fair?" check** that compares a PSA, Partner or buylist offer against recent sold comps for that grade and shows net proceeds after fees for each selling channel. This is item 6 in the monetization research, the net-proceeds router.

**B7. General distrust ("scam", "monopoly", buyback conflict). About 17 (8.5%).**
- "hopefully PSA cleans up their act with low priced 9 buybacks then changing them to Gem 10's to sell" (Play 5★, 2025-12-11)
- "Riding that pokemon scalper bubble until it pops" (Play, 2026-10-17)
- "UNTRUSTWORTHY MONOPOLY COMPANY. Understaffed… They make low ball offers based on old sales data." (Play, 2026-08-08)
- *Opportunity for Ekalight:* stay **grader-neutral**. Show the best grader per card on the numbers (CGC or TAG often win at low values) and name every source and date.

**B8. Membership and billing. About 4 (2%).**
- "They keep your card on file after you cancel the subscription… Then they bill you again next year anyway!" (Play, 2026-04-17)
- *Opportunity for Ekalight:* a lesson for our own paywall. Make cancelling easy and send renewal reminders, which is already the "one-line renewal note" direction.

## Top praise (4–5★, 332 in window)

1. **A free scanner with prices at every grade, pop and dated sales.** "it scans them all without any problems, also gives you the prices from a grade 10 to a 1 or raw card, shows the population and gives you dates on when they sold" (Play, 2026-05-06). "This site doesn't give you an AI generated guess on the grade of your card. instead it gives you real life prices for your card in all grades" (Play, 2026-05-10).
2. **No paywall.** "providing a card valuation and management app that provides the desired features and functionality without hiding them behind a paywall!" (App Store, 2026-10-22). Also "it's not one of those subscribe and you can use the app" (Play, 2026-03-16).
3. **Raw and graded together, plus order tracking, after the rebuild** (for users who weren't broken by it). "Having one place I can check my submissions, current pricing trends and store all my raw cards digitally is a no brainer!" (App Store, 2026-10-15).
4. **The grade reveal and selling straight from the order.** "I love the card reveal 😁" (Play, 2026-02-18). "Such and easy and quick was to list and sell cards post grading." (App Store, 2026-11-01).
5. **Discovering value:** "it already showed me cards I didn't even know were worth hundreds of dollars" (Play, 2026-11-01).

## "I wish it had…" requests

- **A grade estimate for raw cards:** "I wish there was a way… to scan the cards and get what type of grade could it estimate it to be. I also wish there was a chart that showed the recant sales" (Play 4★, 2026-06-24). The PregradeCards review also notes the app still doesn't predict raw grades.
- **Worth after the wait:** "how much something might be worth after waiting eight months for PSA to grade it" (Play, 2026-09-24).
- **Time stamps on each grading step** (Play 4★, 2026-01-08).
- **More graders, including TAG and World Class Grading, and estimates for non-PSA slabs:** "Also need estimates on non-PSA slabs" (Play 5★, 2026-09-28).
- **Sealed product in the portfolio** (Play 5★, 2026-10-06).
- **Custom or stock photos for slabs** (Play 4★, 2026-09-24; App Store 5★, 2026-09-25).
- **Bulk add:** select-all and more than 25 per folder (App Store 3★, 2026-10-13); "add to the collection in mass with out so many clicks" (App Store 4★, 2026-10-30).
- **A card in more than one folder, and an "autographed after opening" flag** (Play 4★, 2026-10-04).
- **PSA value and Card Ladder value as separate tabs**, because "value/return calculations seem significantly off" (Play 4★, 2026-09-22).
- **Faster price updates** (App Store 5★, 2026-10-30).
- **"ALL GRADING COMPANIES NEED AN APP LIKE THIS"** (Play 5★, 2026-06-03): demand for a grader-agnostic version.

## Opportunity table for Ekalight

| # | Cluster | Buildable opportunity | What Ekalight already has |
|---|---|---|---|
| 1 | B1 fees, B2 turnaround, A5 tier info | **Dated, multi-grader cost and wait planner:** fee per tier, minimum-order and value-cap warnings, upcharge risk if the card grades high, break-even grade, best grader. | "Worth grading?", Compare graders, Grade my collection, and `grading_fees.json` for 5 graders. **Missing PSA Value $39.99 and the new turnaround figures**, so update the file. |
| 2 | B2 turnaround, B4 support | **Submission tracker after "sent":** days elapsed against the promised window, missed-date alert, backlog context, then enter grades and swap raw for slab. | The planned Submission list stops at "Mark as sent" / "At PSA · sent <date>". |
| 3 | B5 damage or loss, B3 no explanation | **Pre-ship condition snapshot and evidence pack:** timestamped photos, centering and checklist per card, exportable for disputes. | 4K scanner stills; "Check before sending" in the plan. |
| 4 | A5 removed comps, B6 offers | **Grade-specific sold comps with pop and gem rate**, plus a **"fair offer / net proceeds by channel"** check. | Graded comps (PPT + Scrydex, verification tiers), eBay sold deep links. Pop and gem rate not shown. |
| 5 | A1 scanner, A3 login, A4 slow | **No-login, instant scan of raw cards and slabs**, with price first. | Guest mode, slab cert-first lane, raw visual scanner. |
| 6 | A5 bulk scan, A8 bulk add | **Bulk entry:** multi-card scan and select-all into folders. | Binder 3×3 page scan, scan tray. |
| 7 | A8, wishes | **Every grader in the collection (incl. TAG), user photos on slabs, sealed in the portfolio.** | Multi-grader pricing (Scrydex graded); sealed search on staging; collection add for sealed is parked. |
| 8 | B2 wish | **"Worth when it comes back":** price on the day sent against today, with trend over the wait. | Since-added baseline and sparkline; price history cells. |
| 9 | B7 distrust, B8 billing | **Grader-neutral stance and a clean paywall:** named sources, easy cancel. | Source labels and paywall copy already moving this way. |

## Top 5 opportunities

1. **Grading cost and wait planner with current fees.** This is the largest company-side pain (B1 + B2, about 16% of negatives, and the strongest emotion). Ekalight is about 70% built here, but the fee file is stale on PSA Value and turnaround.
2. **Submission tracker after sending.** No one else offers this across graders, and PSA's own users want time stamps and alerts when a date is missed.
3. **Pre-ship condition snapshot as dispute evidence.** It answers both damage/loss and "no explanation", and builds on scanner photos we already capture.
4. **Grade-specific comps with pop and gem rate, plus a fair-offer and net-proceeds check.** These are the power-user tools PSA removed on Sept 23, plus the Vault lowball complaints.
5. **No-login instant scan and bulk entry.** This directly contrasts with PSA's three biggest app clusters: scanner errors, login walls and slowness (about 45% of negatives combined, mostly from the rebuild).

## Sources

- App Store lookup: https://itunes.apple.com/lookup?id=996239729&country=us
- App Store review RSS: https://itunes.apple.com/us/rss/customerreviews/page=N/id=996239729/sortBy=mostRecent/json (and the `/xml` variant)
- Google Play: https://play.google.com/store/apps/details?id=com.psacard.certverification (reviews via the PlayStoreUi batchexecute `UsvDTd` endpoint)
- Heavy, PSA app update (Sep 23 2026): https://heavy.com/sports/cards/psa-app-update-raw-collection/
- SI, Value tier reopens (Oct 28 2026): https://www.si.com/collectibles/psa-to-reopen-value-service-tier-introducing-reduced-turnaround-times
- cardgrade.io backlog and tier table (updated Nov 28 2026): https://cardgrade.io/blog/record-october-grading-psa-backlog-6-8m-november-2026
- PregradeCards app review: https://pregradecards.com/blog/psa-app-update-2026 (search snippet only)
- PSA backlog tracker: https://www.psacard.com/info/backlog-tracker
- Prior internal docs: `docs/competitor-research-centering-grading-collecting-2026-09-09.md`, `docs/monetization-niche-research-2026-11-29.md`, `docs/grading-agent-plan-2026-11-29.md`
