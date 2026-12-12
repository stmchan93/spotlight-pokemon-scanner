# User complaints: HoloDex and Rare Candy (2026-11-30)

*Read-only research. Purpose: find features Ekalight could build, or do better, based on what users of two competing apps complain about and praise. Window: Dec 2025 – Nov 2026 (last 12 months) unless noted.*

## Bottom line

- **HoloDex** is an aggressively monetized AI-grading app with a 35-scan lifetime cap. Its 4.8★ App Store rating hides a very negative recent review stream: in the newest 1,001 Google Play reviews, the average is **3.2★** and a third are 1★. About **38% of negative reviews are about the paywall or scan cap**. About **26% are about AI grading**: people can't try it before paying, the ads make it look free, and the grades don't match real PSA/BGS results.
- **Rare Candy** wins on **free unlimited scanning plus binders**. That is the single most praised thing across both apps. Its pain is **scanner reliability**: a June 2026 rebuild collapsed accuracy, and about 38% of negatives are about misidentification. Its second pain is **Instapacks** (digital pack "rips" for real cards): complaints about pull-rate/EV, gambling, and shipping or vault losses. Email/phone-code login loops are a strong third.
- **For Ekalight, the main lesson is positioning, not features.** We already ship most of what users of both apps ask for: unlimited free scanning, binder 9-up scan, EN/JP, CSV export, cost basis, "worth grading?", sold comps, watchlist targets, deal radar (staging), and multi-TCG (staging). The gaps users name most that we could still close are:
  1. a free, honest, *explainable* grading preview with a stated accuracy record;
  2. trustworthy per-variant pricing that shows its source (holo/reverse/normal defaults, LP < NM sanity);
  3. a "default printing" choice for bulk scanning;
  4. password/OAuth sign-in with no email-code loops;
  5. Chinese/Korean/other-language and non-USD *display* requests. Chinese/Korean is a real gap. Non-USD conflicts with our USD-only rule, so we should note it and not build it.

## Method and limits (read first)

| Source | HoloDex | Rare Candy |
|---|---|---|
| Google Play, newest-first (batchexecute `UsvDTd`) | 1,028 pulled (2025-10-04 → 2026-11-28); **1,001 in window**; 479 rated ≤3★ with text | 1,109 pulled (2024-12-03 → 2026-11-29); **821 in window**; 266 rated ≤3★ |
| App Store US RSS (mostRecent + mostHelpful) | 100 unique (99 in window); 63 rated ≤3★ | 145 unique (141 in window); 33 rated ≤3★ |
| **Negative (≤3★) reviews analysed** | **542** | **299** |
| Positive (≥4★) reviews analysed | 546 | 663 |

- **The Apple RSS feed was badly degraded today.** Most `page=N` requests returned empty feeds even after 10 retries per page with backoff, for US/GB/CA/AU. Only 2–3 pages per app came back, so the App Store side is **~100–145 reviews per app, not the 150+ targeted**. The App Store web "see all reviews" page was not used: the token-scraping approach was declined by the permission system. Google Play carries the volume instead, which skews this toward Android users.
- **Clustering is keyword-based and multi-label.** One review can count in several clusters, so percentages don't sum to 100. I tuned the regexes by hand-reading about 300 negative reviews (all quoted text below is verbatim). Treat counts as ±20% and rankings as reliable only where gaps are large. Short reviews ("trash", "scam") land in "unclassified": 123 for HoloDex, 46 for Rare Candy.
- **No Reddit or forum evidence**, as in earlier rounds (blocked or not attempted). Web search found nothing substantive beyond store pages and third-party paywall teardowns.
- **Review-volume artifacts.** Rare Candy's Play reviews jump from about 30–80/month to **294 in Sep 2026** and about 150–200/month afterward, mostly 5★. That pattern looks like an in-app review prompt after the rebuild/Instapacks launch, and it inflates the headline rating. HoloDex users say it "asks for a rating before you even finish the quick tour", which likewise props up its 4.8★.
- Rare Candy replied to 809 of 821 Play reviews (mostly templates); HoloDex replied to 234 of 1,001.

---

## 1. HoloDex

**Identity.** "HoloDex – TCG Scan & Collect" by Mavelli FZCO. iOS [id6747442689](https://apps.apple.com/us/app/holodex-tcg-scan-collect/id6747442689) (first released 2025-09-08, v2.5.3 on 2026-11-11). Android `com.getholodex.app`, 1M+ downloads, updated 2026-11-10.

**Ratings.** App Store US **4.83★ / 26,160 ratings**. Google Play **4.7★ / 28.3K reviews**. The recent review stream is much worse: newest 1,001 Play reviews average **3.2★** (1★ = 332, 5★ = 420); App Store RSS sample averages 2.55★.

**Price / paywall.** Free download. **35 free scans lifetime** (not per day; users report 30–35, and a teardown shows "34 scans remaining"). AI grading is **Pro-only, with no free try**. Account required before use. US IAP list: Weekly $4.99; Pro $7.99; Monthly $12.99; English $9.99 / $39.99; Yearly $49.99; "Premium functionalities" $49.99; promo/discount SKUs $24.99, $29.99, $34.99. Play lists "$4.99 – $49.99 per item". A soft-gate paywall on onboarding, "70% OFF" countdown offers ([Adapty teardown](https://adapty.io/paywall-library/holodex/)). Third-party estimate: about $150–300K/month revenue ([screensdesign](https://screensdesign.com/showcase/holodex-tcg-scan-collect)), unverified.

**Core features.**
- Scanner; AI grading (centering, whitening, surface).
- Portfolio with P&L; wishlist; Sealed tab (2.3); Binders (2.5, Nov 2026); Slabs (2.1).
- Gainers/losers; posts/friends; multi-currency; CSV import.
- 11 TCGs: Pokémon, One Piece, Lorcana, YGO, MTG, DBS, Digimon, Gundam, Union Arena, Riftbound, SWU.
- UI in JA/ZH/KO/FR (2.4).

### HoloDex complaint clusters (542 negative reviews)

| # | Cluster | Count | Share of negatives |
|---|---|---|---|
| 1 | Paywall / scan cap / subscription price / "money grab" | 205 | 38% |
| 2 | AI grading: paywalled with no trial, ads imply free, inaccurate | 140 | 26% |
| 3 | Price accuracy (inflated, stale, wrong variant/grade price) | 88 | 16% |
| 4 | Scan misidentification, incl. **everything defaults to holo/foil** | 79 | 15% |
| 5 | Bugs / lag / crashes / camera focus | 64 | 12% |
| 6 | Missing cards/sets/languages (CN, KR, JP gaps; non-Pokémon sets weeks late) | 59 | 11% |
| 7 | Forced account / login errors | 44 | 8% |
| 8 | Nags: review prompt before tour, upsell notifications, misleading ads | 40 | 7% |
| 9 | Collection management: can't edit variant, no export, bulk add broken | 30 | 6% |
| 10 | Billing surprises / unrecognized charges / no refunds | 30 | 6% |

Sub-counts:
- 83 say they can't try grading before paying; 35 cite the 30/35-scan cap explicitly; 35 cite misleading ads.
- 34 cite non-Pokémon coverage lag (MTG, Lorcana, Gundam, YGO); 33 cite holo/foil/variant defaults.
- 28 say the AI grade was wrong or broken; 19 cite missing graded (slab) prices; 15 cite odd charges.

**1. Paywall / scan cap (38%)**
- "the 35 free scans are the only ones you ever get. Easy uninstall." (Google Play, 2026-11-12, 11 helpful)
- "free 35 scans? really? I have thousands in bulk because I learned some of tbe bulk looking cards can hold value so im trying to see what to sleeve. such a scam" (Google Play, 2026-07-28)
- "I wish you could scan as many cards as you like, and they could keep the paywall just for adding them to your collection" (App Store, 2026-08-13, 4★)

**2. AI grading paywalled / inaccurate (26%)**
- "I saw an ad about this app on YouTube, a YouTuber AI grading Pokémon cards he pulled. I download the app and you HAVE to PAY to use the AI grading." (App Store, 2026-04-12)
- "I then purposefully put a crease down the middle of a card and the AI grading gave it a 9.7." (App Store, 2026-06-14)
- "I submitted 11 cards all were 9.5 or 10 per holdex all came back 6 7 8" (App Store, 2026-08-06); "Had a card come in as a 9.7 so I sent it to Beckett for grading and it came back a 8.5" (Google Play, 2026-08-19)

**3. Price accuracy (16%)**
- "the prices shown on many of my cards are way over or under what they're actually going for. id like some transparency and an explanation of how they price cards." (Google Play, 2026-11-17)
- "will give you prices 5/10x that of average last 10 sold" (Google Play, 2026-08-31)
- "when changing from different grades for cards, it doesn't seem to adjust… App shows PSA10 price but when changing to PSA9 it maintains" (Google Play, 2026-06-21)

**4. Scan misidentification / holo default (15%)**
- "literally every single card i scan shows up as a holo and yet none of them are" (Google Play, 2026-10-28)
- "100% of the vendors I met with shared how many cards the scan got wrong, how they avoid HoloDex like the plague" (Google Play, 2026-11-01)
- "choose the default scanning version standard/Holo… autoscan when a card is detected instead of pressing every time" (Google Play, 2026-06-04)

**6. Coverage gaps (11%)**
- "I need it to work for chinese cards. half the of then come up japanese" (Google Play, 2026-11-08)
- "Lorcana Wilds Unknown has been out for three weeks, and they still don't have those added." (Google Play, 2026-05-29, 7 helpful)
- "Adding Japanese Pokemon to portfolio is completely broken… CSV import only looks at card name, not card number" (Google Play, 2026-08-21)

**7–10. Account, nags, management, billing**
- "Asks for a rating before you even finish the quick tour, then immediately begs you to buy their subscription" (Google Play, 2026-07-22)
- "you cannot edit the card in your portfolio. You have to delete it and scan it again." (Google Play, 2026-11-12)
- "Payed $12.99 for a monthly and they took $51.99 out of my bank." (App Store, 2026-05-08)

### What HoloDex users praise (546 positive)

Mentions among positive reviews:
- prices/value tracking and collection/portfolio organization: 38 each;
- AI grading "phenomenal"/useful: 30 (mostly subscribers);
- easy to use: 25;
- multi-TCG: 14.

Quotes:
- "the AI grading system is phenomenal!" (Google Play, 2026-01-15)
- "this is the best at finding your actual card when scanned. I like how you can save your entire collection." (Google Play, 2026-01-23)

**Positive reviews are mostly short and generic. Only 199 of 546 are longer than 25 characters**, consistent with prompted ratings.

### HoloDex "I wish it had…"

- More or free scans (5+ mentions; e.g. "every day you would get like 5-10 more scans").
- Chinese / Korean / Thai / German / Indonesian cards.
- Graded prices in the collection value chart.
- A note field per card.
- Auto-scan like ManaBox.
- An accuracy report for AI grading ("would like to see how accurate it is").
- Upload a photo to grade.
- Track ETBs and booster boxes.
- NZD and other currencies.

---

## 2. Rare Candy

**Identity.** "Rare Candy: TCG Card Scanner" by Rare Candy LLC (reviewers associate it with Pokémon YouTuber Leonhart). iOS [id1608616408](https://apps.apple.com/us/app/rare-candy-tcg-card-scanner/id1608616408) (since 2022, v3.7.0 on 2026-11-25). Android `com.rarecandy.rarecandy`, 100K+ downloads, Teen rating.

**Ratings.** App Store US **4.82★ / 13,897 ratings**. Google Play **4.8★ / 8.15K reviews**. Newest 821 Play reviews average 3.8★; App Store RSS sample averages 4.13★.

**Price / paywall.** **Free, unlimited scanning, no subscription found.** Revenue comes from:
- **Instapacks**: paid digital packs of real cards. Users mention $2.50, $5 and $10 packs. Cards can be kept in a Vault, shipped (users cite a ~$10 shipping minimum), or exchanged for "Candy" credit (usable only at 500+).
- A **marketplace**: verified sellers, auctions, drops, sealed, with buyer processing fees.
- Play IAP range "$4.49 – $149.99 per item".

**Core features.**
- Raw + slab scanner (EN + JP); "Multi" scan mode (3.5.0, Oct 2026).
- Digital binders (cap of 6–10 reported); master-set tracking; wishlist ("Wantlist") feeding Movers.
- Collection value over time; "Grade Worthy" raw-vs-graded comparison.
- Biggest Movers; social feed (pulled, then partly restored).
- Bulk actions (3.4.0); artist filter (3.7.0).
- Multi-TCG is limited: reviews mention Pokémon, One Piece, MTG and Gundam, with **no YGO**.

### Rare Candy complaint clusters (299 negative reviews)

| # | Cluster | Count | Share of negatives |
|---|---|---|---|
| 1 | Scan misidentification / "can't find a match" | 114 | 38% |
| 2 | Bugs / lag / crashes / auto-shutter loops | 61 | 20% |
| 3 | **Update regression** ("was great before the update"), concentrated in Jun 2026 | 58 | 19% |
| 4 | Price accuracy (inflated or halved; LP/MP priced above NM) | 54 | 18% |
| 5 | Instapacks: pull rates below cost, gambling, kids | 46 | 15% |
| 6 | Login / email-code / phone-number loops, signed out | 42 | 14% |
| 7 | Collection management (sort not retained, binder cap, no export, delete via "report a problem") | 28 | 9% |
| 8 | Shipping / vault / damaged cards / slow support | 23 | 8% |
| 9 | Removed features (community feed, full shop) | 20 | 7% |
| 10 | Coverage: Chinese/Korean, YGO, non-USD currency, outside US | 18 | 6% |

Negative reviews by month spike in **Jun 2026 (64, vs 5–29 in other months)**, the month of the "rebuilt from the ground up" release. The developer replied: "We were able to identify an issue in the last release with the scanner…" (14 times).

**1 + 3. Scanner misidentification and the June regression (38% / 19%)**
- "before the app was accurate about 80% of the time but now its less than 10%. The scanner will pull the name the card in the intial scan but give you completely wrong cards after." (Google Play, 2026-06-21)
- "used to be the best for scanning cards, now the scanner sucks, always shows me the wrong card AND in Japanese 80 percent of the time" (Google Play, 2026-06-20)
- "This used to be amazing! Like top-tier but now the scanning is horrible. It gets it wrong 50% of the time!" (App Store, 2026-11-08)

**2. Bugs / auto-capture loops (20%)**
- "Now the app repeatedly takes pictures when attempting to scan a SINGLE card" (Google Play, 2026-07-31, 6 helpful)
- "If you scan a binder page it will crash out. Individual scans seem to be fine." (Google Play, 2026-11-05, 4★)
- "Every time I scroll on my list of sets for Pokémon, the app crashes about 15 sets down." (Google Play, 2026-09-18)

**4. Pricing (18%)**
- "LP and MP prices are higher than NM. They are aware of the issue but it's been like this for a while." (Google Play, 2026-10-05)
- "prices are way off. scanned a card that claimed to be $28. it's like $5 n eBay." (Google Play, 2026-11-13)
- "gives me a price with no proof of any listings for it" (Google Play, 2026-09-03)

**5. Instapacks (15%)**
- "Aside from the <2% chance of pulling something worthwhile which is literally the posted odds… the return on them is on average less than 50% of the candy/money spent." (App Store, 2026-11-12)
- "you guys where great in the beginning now you try to get kids addicted to gambling on mystery products" (Google Play, 2026-07-01)
- "Prioritizing giving people a way to gamble over providing a way to export their scans or collection to a simple csv is WILD." (Google Play, 2026-09-13)

**6. Login loops (14%)**
- "why can't I just have a password like every other site" (Google Play, 2026-10-24)
- "every 2-3 times I try to use it, it gets stuck in a loop of entering my email address" (Google Play, 2026-04-25)

**7–10. Management, shipping, removed features, coverage**
- "the only way i can currently find… to delete a card in my collection is to 'report a problem.'" (App Store, 2026-05-13)
- "I pulled some pretty valuable cards and they arrived damaged. I tried emailing a while back and got no response." (App Store, 2026-09-23)
- "Got rid of their marketplace, tracking, community, everything." (Google Play, 2026-06-23)
- "There are a lot more then just English and Japanese cards just saying" (App Store, 2026-11-07)

### What Rare Candy users praise (663 positive; strongest praise in either app)

Mentions among positive reviews:

| Theme | Mentions |
|---|---|
| Collection tracking / binders | 157 |
| Easy / intuitive | 119 |
| Prices / value | 110 |
| **Free / unlimited scans** | 92 |
| Instapacks fun | 64 |
| Fast or accurate scanner | 63 |
| Shows / pricing at a shop | 21 |

Quotes:
- "Finally, an app that has unlimited scans to add to collections for free." (App Store, 2026-10-27)
- "most of these apps to scan Pokémon cards charge you after so many scans… Not this app" (App Store, 2026-04-20)
- "This app is great for pricing cards at a card shop that doesn't have prices… We price on the spot." (Google Play, 2026-11-06)
- "if I scan a card that I already have I can see the card listed in my collection and the condition. That makes it really helpful when I'm shopping at shows." (App Store, 2025-08-07)

### Rare Candy "I wish it had…" (55 wish-style reviews)

| Request | Mentions |
|---|---|
| Non-USD currency (GBP, AUD, generic) | ~8 |
| Chinese / Korean cards | ~7 |
| YGO and other games | ~6 |
| Export / import collection | 3 |
| Follow friends / see their collections | ~5 |
| Price-paid field | 1 |
| Sealed scanning | 1 |
| Retained sort, sort by Pokédex number, manual ordering | — |
| More binders/folders, multi-delete | — |
| Deeper card insights; "which cards moved, not just the total" | — |
| AI grading | — |
| Sell cards in-app | — |

---

## 3. Buildable opportunities for Ekalight, one per cluster

Legend: **HAVE** = shipped; **STAGING** = built, not in prod; **GAP** = not built; **NO** = conflicts with an existing owner rule.

### HoloDex clusters

| Cluster | Opportunity | Status |
|---|---|---|
| Paywall / scan cap (38%) | Keep scanning unlimited and free. Say so loudly in ASO and onboarding ("No scan limits. Ever."), and show a free preview of every Pro feature. | HAVE (owner policy, free-vs-pro audit) |
| AI grading paywalled / inaccurate (26%) | Offer a **free first grade preview per day**. Show *why* (centering %, defect overlays) and a published **calibration record** (our estimate vs returned PSA grade). Frame it as "worth grading?" EV, not a fake 9.7. | PARTIAL: worth-grading + centering HAVE; Pro grading planner STAGING; calibration record GAP |
| Price accuracy (16%) | Show the price source + "last 10 sold" next to every value, and make grade/condition switches change the number. | HAVE (TCGCSV main + sold comps + per-grade). Keep the source label visible |
| Holo/foil default misID (15%) | Add a **"default printing for this session" toggle** (Normal / Holo / Reverse) on the scan tray for bulk scanning. Never assume holo. | GAP (cheap; RN tray) |
| Bugs / camera focus (12%) | Keep the macro-lock and cold-AF fixes; add a visible "tap to refocus". | Mostly HAVE |
| Coverage lag: CN/KR, new sets, non-Pokémon (11%) | Add a new-set-day SLA via the daily sync. Publish "sets added this week". Chinese/Korean is a real gap: the Scrydex catalog is EN+JP only. | Sync HAVE; CN/KR GAP |
| Forced account (8%) | Keep guest mode; never gate the first scan behind sign-up. | HAVE (guest mode) |
| Nags / review-before-use (7%) | Ask for a review only after a success moment (e.g. 10th correct scan). Never during the tour. | Check `review-prompt.ts` trigger |
| Can't edit variant / no export (6%) | Allow editing printing/condition in place; keep CSV free. | Edit fields + CSV HAVE |
| Billing surprises (6%) | RevenueCat with a plain price screen, no fake "70% OFF" countdowns, a monthly option, and an easy restore/cancel. | Planned (Pro plan) |

### Rare Candy clusters

| Cluster | Opportunity | Status |
|---|---|---|
| Scan misID (38%) + update regression (19%) | Add a **release-gate scan-accuracy regression test** (show holdout top-1 must not drop) before any scanner/OTA ship. Market "accuracy you can check": top-5 alternatives in the tray. | Holdout eval HAVE; formal CI gate GAP |
| Bugs / auto-shutter loops / binder-page crash (20%) | Our 9-up binder scan is the differentiator Rare Candy crashes on. Harden it and demo it in marketing. | HAVE (binder 9-up) |
| Pricing incl. LP > NM (18%) | Add a **condition-monotonicity guard**: never show LP/MP above NM. Add "no recent sales" badges in place of made-up prices. | LP/MP resolver fixed (HAVE); add a monotonic guard + test if absent |
| Instapacks gambling / EV (15%) | **Don't build pack-ripping.** Instead build an "Is this rip worth it?" pack-EV calculator (already researched as doable). It serves the same audience and is the honest counter-position. | Pack EV researched, GAP |
| Login loops (14%) | Offer Apple/Google sign-in + password fallback; resilient OTP with a 60s cooldown; never sign users out silently. | Mostly HAVE (Supabase + Resend); verify Android OTP paste flow |
| Collection mgmt: sort, binder cap, delete, multi-select (9%) | Persist sort per screen; remove binder caps; one-tap delete; multi-select bulk ops. | Bulk HAVE; verify sort persistence |
| Shipping / vault / support (8%) | Not applicable: we don't hold inventory. Lesson: answer support fast at shows. | N/A |
| Removed community / shop (7%) | Keep social stable; add "follow friends / view their binder" (the top RC social wish). | Social HAVE; friend-search UX check |
| Coverage: CN/KR, YGO, currency (6%) | YGO via multi-TCG; CN/KR GAP. **Non-USD display conflicts with the USD-only rule**: decline, or show "USD" explicitly. | YGO STAGING; others GAP / NO |

### Cross-app feature requests worth tracking

| Request | Status |
|---|---|
| Price-paid / cost basis | HAVE |
| Sealed tracking | Sealed search STAGING; sealed collection add parked |
| "Which cards moved, not just the total" | Row trend / since-added HAVE; a "top movers in your collection" digest is cheap |
| Notes per card | GAP; small |
| Auto-scan when card detected | Check scanner settings |
| Graded value in the portfolio chart | Prod has graded cells; staging by design does not |

## 4. Top 5 opportunities

1. **"Unlimited scans, free forever" as the headline.** This is the #1 HoloDex complaint (38% of negatives) and the #1 Rare Candy praise theme (92 explicit mentions). We already have it; it is a positioning and ASO move, not a build. Pair it with Pro priced for *monitoring and grading*, never scanning.
2. **Honest, try-before-you-pay grading.** Give one free full grade per day. Show the evidence (centering numbers, defect callouts, "worth grading?" EV across graders) and publish a calibration record against returned slabs. This directly answers HoloDex's 26% grading cluster: "can't try it", "ads said free", "9.7 came back 6".
3. **Scanner-accuracy release gate plus a bulk-scan "default printing" toggle.** Rare Candy lost a year of goodwill to one scanner regression (Jun 2026 spike: 64 negatives in a month). HoloDex's holo-default is its #4 complaint. A CI gate on the show holdout, plus a Normal/Holo/Reverse session default in the tray, is cheap and protects our best asset.
4. **Price-trust UI.** Show source + last sold + "no recent sales" on every value. Enforce NM ≥ LP ≥ MP monotonicity and grade-switch correctness. That is 16–18% of negatives in both apps. We have the data (TCGCSV, sold comps, per-grade); the job is guards and visible provenance.
5. **Pack-EV / "should I rip or buy the single?" instead of pack-ripping.** Rare Candy's Instapacks draw gambling and EV anger (15%). An EV calculator, already researched as feasible, takes the opposite, trustworthy side for the same audience and fits our grading/value positioning. **Runner-up:** Chinese/Korean card support. It is requested in both apps, but we have no catalog source, so it is a data project.

## Sources

- iTunes Search/Lookup API: `https://itunes.apple.com/lookup?id=6747442689,1608616408&country=us`
- App Store review RSS: `https://itunes.apple.com/us/rss/customerreviews/id=<ID>/sortBy={mostRecent,mostHelpful}/page=N/json`
- App Store listings (IAP + version history): [HoloDex](https://apps.apple.com/us/app/holodex-tcg-scan-collect/id6747442689), [Rare Candy](https://apps.apple.com/us/app/rare-candy-tcg-card-scanner/id1608616408)
- Google Play listings + review endpoint: `com.getholodex.app`, `com.rarecandy.rarecandy`
- [Adapty paywall teardown – HoloDex](https://adapty.io/paywall-library/holodex/); [screensdesign – HoloDex](https://screensdesign.com/showcase/holodex-tcg-scan-collect)
- Internal: `docs/competitor-research-centering-grading-collecting-2026-09-09.md`, `docs/monetization-niche-research-2026-11-29.md`, `docs/free-vs-pro-audit-2026-11-29.md`
