# Sell decisions and monitoring, not prices

*Research report, 2026-11-29. Scope: the Pokémon TCG hobby first, with One Piece, Lorcana, MTG and sports cards as analogies. Purpose: help Ekalight choose niches it can charge for.*

**Bottom line.** In late 2026, collectors pay for three kinds of thing:

1. **Getting product they couldn't otherwise get.** Restock alerts cost $6–25/mo.
2. **Saving or making money as a seller.** Vendor POS and profit-and-loss tools cost $10–25/mo. DeckTradr Pro users call it "game changing."
3. **Monitoring at scale.** Many tracked items and many price alerts cost $10/$25/$50 in sports, and $5–8 in Pokémon.

Nobody pays just to see what a card is worth. Shiny, Ludex (until August), TCGplayer and PriceCharting's website all give that away, and reviewers punish apps that charge for it. The biggest pain that changed in 2026 is grading. PSA raised every fee on Feb 10, paused its Value tiers from June 2 because of a backlog of about 10–14 million cards, and drew a #NoPSAMay boycott. Collectors still spend $25–80 per card on grading. **No product sells a trustworthy "should I grade this, and where?" decision.** Ekalight already has the first version of that answer on its card page.

The best first paid offer is a cheap **Ekalight Pro at about $5.99/mo or $49.99/yr**, with a limited "founding" lifetime option. It would bundle:

- a multi-grader grading planner (fees, wait time and population data across graders);
- quantity-gated watchlist and deal alerts;
- an insurance-ready collection report.

Scanning stays free and unlimited. At about 257 monthly users, this offer is a test of willingness to pay, not a revenue line. A paid vendor tier around $19.99/mo should wait until vendor interviews confirm the pain.

**Confidence caveat.** Reddit could not be read at all in this round, or in the September rounds. Every claim about how often a pain comes up is therefore based on forums (Elite Fourum, PokéBeach), news coverage, app-store reviews and vendor pages. Those sources over-represent serious collectors and app users, and under-represent casual and young collectors.

## What we have vs what we'd need, in plain English

Ekalight already has the expensive parts:

- a scanner with no scan cap (the cap is the category's top complaint);
- a collection with portfolio value;
- TCGplayer, eBay and graded pricing, with sources shown;
- a card page that already computes "worth grading?";
- a watchlist with price targets and eBay deal alerts;
- set and card analytics, AI chat, and a show event guide.

That covers most of what competitors charge for. The gap is not features. It is three other things:

**First, nothing is packaged as a paid product.** There is no paywall, no free-vs-paid line and no checkout. Our own notes also flag that free premium in production builds is an App Store blocker.

**Second, the two features with the best fit to a paid need are still thin.**
- The grading calculation assumes a flat ~$25 PSA fee and nothing else ([internal spec](docs/grading-advisor-and-trade-analyzer-spec-2026-07-16.md)). It ignores PSA's Feb 2026 fee rise, the paused Value tiers, the new $59.99 Standard tier, wait times, and the CGC, BGS and TAG alternatives.
- The eBay deal radar was live only on staging as of our last internal check. It runs on a 5,000-call-per-day eBay quota that already limits how many cards can be watched. That limit makes alert volume a natural thing to put behind a paywall.

**Third, we have no paying audience yet.** Even a strong 3–5% conversion of 257 monthly users is 8–13 subscribers, which is tens of dollars a month. The first paid offer is for learning who pays and for what.

What we would need, roughly in order:

1. a paywall and billing (StoreKit and Play Billing, or RevenueCat);
2. an upgraded grading planner with real fees, turnaround and population data across graders;
3. the deal radar in production, with a free alert quota;
4. a one-tap PDF "insurance inventory" report;
5. later, if interviews back it, a vendor mode: stack-to-offer, a bought/sold log, and per-show profit and loss.

## Ranked niches: where pain meets proof of payment

The ranking weighs four things: how fresh and well documented the pain is, whether people already pay for something nearby, how well current products serve it, and how much of it Ekalight already has built. Evidence strength is graded for this research round without Reddit, so "strong" means several independent non-Reddit sources agree.

| # | Niche | Who has the pain | Evidence | Who serves it today, how well | What people pay today | Ekalight fit | Effort |
|---|---|---|---|---|---|---|---|
| 1 | **Grade-or-not and which-grader planner** | Collectors with $20+ raw cards; flippers | Strong on pain, weak on willingness to pay for a *tool* | AI pre-graders (2–3.4★, low trust); hand-entry calculators; nobody combines fees, wait time, population and per-grade price | $25–80/card grading; AI graders $4.99–24.99/mo; Market Movers puts grade-ratio "Intelligence" in its $49.99 tier | Very high (card page already computes it) | Small–medium |
| 2 | **Monitoring at scale: watchlist targets and deal alerts** | Active buyers, set chasers, flippers | Moderate | eBay saved searches (keywords only, free); Market Movers 5/20/unlimited alerts; PokeData Gold 20 alerts; indie deal finders unproven | Alerts sold inside $8–25/mo subscriptions | High (built; staging) | Small |
| 3 | **Vendor and show-seller toolkit** (stack → offer, P&L, tax export) | Show vendors, side-hustle sellers | Strong on willingness to pay | DeckTradr Pro leads (1,383 ratings); 7+ new apps in Apr–Aug 2026 with fewer than 30 ratings each | $5–25/mo; DeckTradr Pro $24.99/mo or $199.99/yr | Medium (scanner, binder page, event guide; no POS) | Medium–large |
| 4 | **Insurance-ready inventory and valuation report** | Owners of $5k+ collections | Moderate on pain, none on willingness to pay | Insurers require the owner's own inventory; no tool found | Insurance about $175–550/yr; no report product | High (collection and prices exist) | Small |
| 5 | **Market data / "investor" tier** (indexes, movers, sealed ROI) | Investors, sealed holders | Strong in sports, moderate in Pokémon | Card Ladder, Market Movers, PokeData, PokeInvesting, paid spreadsheets | $15–50/mo; a paid sealed-ROI spreadsheet | Medium (analytics exist; our own buy-signal backtest failed) | Medium |
| 6 | **Net proceeds and best-channel-to-sell router** | Small sellers | Moderate (Jan 2026 forum threads) | Nobody; sellers do the math by hand | Fees, not tools: eBay 13.25%, PSA Vault consignment 7–16% | Medium (pricing exists; fee tables needed) | Small–medium |
| 7 | **Show-attendee ↔ vendor connection** (featured tables, who's selling what) | Show organizers, vendors | Weak–moderate | VendorDex paid featured listings; Vendy RSVP; Vendilot "collector code" | Bundled inside vendor tiers at $5–10/mo | High (event guide is the attendee use case) | Medium |
| 8 | **Japanese import landed cost and JP-first coverage** | EN collectors buying JP; One Piece players | Weak–moderate | Nobody for landed cost; One Piece JP coverage is indie-only | Proxy fees per item and order; no tool | Medium (EN↔JP link exists) | Small |

### 1. Grading planner: the 2026 pain with no trustworthy tool

The grading pain is documented, current and expensive.

**What happened to PSA in 2026:**
- **Every tier rose by about $5 on Feb 10.** Value Bulk went from $21.99 to $24.99 and Regular from $74.99 to $79.99 ([Collectors Universe forum](https://forums.collectors.com/discussion/1120795/another-price-increase-with-less-service); [PSA](https://www.psacard.com/info/submission-updates)).
- **The Value tiers were paused from June 2** while the backlog sat near 10–14M cards ([SI](https://www.si.com/collectibles/psa-backlog-falls-12-million-means-card-grading-2026); [iCv2](https://icv2.com/articles/news/view/62495/psa-will-temporarily-shut-down-value-grading-tiers)).
- **A new $59.99 Standard tier with a 90–100 business-day wait** opened on Sept 14 ([Sports Collectors Daily](https://www.sportscollectorsdaily.com/psa-to-launch-new-59-99-standard-grading-option-sets-european-launch/)).

**How collectors reacted.** On the Collectors Universe forum: "at these price levels and turnaround times, it's not worth it" and "the payoff is now worse than playing scratchers" ([forum, 2026-02-10](https://forums.collectors.com/discussion/1120795/another-price-increase-with-less-service)). The #NoPSAMay write-up argued that "a nice raw EX-MT card is often a better buy than paying a $35 grading premium for a PSA 6 holder" ([Card Shop Finder, 2026-05-08](https://thecardshopfinder.com/blog/nopsamay-2026-psa-boycott-explained-20260508/)). Elite Fourum sellers compare PSA at about $19–25/card with Fanatics CGC at about $10 ([Elite Fourum, Jan 2026](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)).

**Why the AI-grader category can't fill the gap.** It is the low-trust tier. One HoloDex reviewer wrote: "Holodex gave my card a 9.6. I trusted that an decided to invest in a grading… I had to spend $150 for the grading. It came back a 6." ([App Store, 2026-10-09](https://apps.apple.com/us/app/id6747442689)).

**What no one sells, and what Ekalight can.** A planner that does not guess the grade. Instead it uses identity, per-grade prices and population data to answer three questions:
- whether the price spread between raw and graded survives fees and wait time;
- which grader is cheapest for a given expected outcome;
- which cards in *my* collection are worth a submission at all.

The prior centering research found that no competitor combines per-grade price with population ([competitor research, Sept 2026](docs/competitor-research-centering-grading-collecting-2026-09-09.md)).

**What is not proven.** That people will pay for the planner itself. Nobody was found saying "I'd pay for a grading calculator." The argument rests on the spend it protects: one 20-card PSA submission costs more than a year of any collector app.

### 2. Monitoring at scale: the paywall shape the market already accepts

Across sports and MTG, the paid line sits on **quantity of monitoring, not on lookups**:
- Market Movers gates collection size (25 → 250 → unlimited) and alerts (5 → 20 → unlimited) at $9.99/$24.99/$49.99 ([Market Movers](https://www.marketmoversapp.com/)).
- MTGGoldfish Premium includes unlimited price alerts at $5.99/mo ([MTGGoldfish](https://www.mtggoldfish.com/premium)).

Collectors in the Elite Fourum selling thread advise each other to "set notifications on wanted items" ([Elite Fourum, Jan 2026](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)). The free baseline, eBay saved searches, matches only keywords and a price, not "below market" ([eBay help](https://www.ebay.com/help/buying/search-tips/saved-searches?id=4051)). Indie under-market finders exist, but their claims are unverified ([Product Hunt](https://www.producthunt.com/p/jimmy-s-deal-finder/jimmy-s-pokemon-deal-finder)).

Ekalight's deal radar already filters to US, near-mint, real-card listings, which matches the eBay-only gap. Its eBay call quota makes "5 watched cards with deal alerts free, unlimited on Pro" a gate driven by real cost, not an artificial one.

**Two cautions:**
- **Alerts are bought as features, not as products.** No standalone paid alert service for singles was found.
- **The 12% "under market" threshold is unvalidated.** It is still a guess.

### 3. Vendor toolkit: the clearest willingness to pay, in a crowded young field

Vendors say outright that subscriptions are worth it when the tool saves comping time and tracks money:
- "cut down the time it takes for me to comp a stack of cards by over 75%… the pro version with the vendor POS allows me to easily track all of my sales, purchases, expenses" ([DeckTradr, App Store, 2026](https://apps.apple.com/us/app/id6748241256))
- "Pro sub completely worth it and there is no other app on the market doing what this one does" (same source, 2026-01-20)

DeckTradr is also winning switchers from Collectr ("far better than collectr. They got too stingy," 2026-11-23).

The field is young. Vendilot, GlassCase, CardShow Pro, VendBook, VendorDex and Vendy all launched or matured between April and August 2026 and have 2–27 ratings each, at $5–25/mo (store pages for [Vendilot](https://apps.apple.com/us/app/id6761602227), [CardShow Pro](https://apps.apple.com/us/app/id6774425130), [VendBook](https://apps.apple.com/us/app/id6802364370), [Vendy](https://apps.apple.com/us/app/id6760636027)).

It ranks third, not first, for two reasons:
- **The fit is weaker.** Our show users are mostly attendees, and a POS, inventory and tax-export product is a large build.
- **Our prior plan needs a check first.** It said to interview about 10 vendors before building ([problem discovery, Sept 2026](docs/problem-discovery-research-2026-09-24.md)), and that has not happened.

### 4–8. Smaller niches that bundle better than they sell alone

**Insurance report (niche 4).** Specialist collectibles insurers skip appraisals but **require the owner to keep an itemized inventory** ([Collectibles Insurance Services](https://collectinsure.com/pokemon-insurance/)). Coverage runs about $250–500/yr for a $50k collection ([Card Shop Finder, Apr 2026](https://thecardshopfinder.com/blog/how-to-insure-valuable-card-collection/)). Two collectors were robbed at gunpoint after a New Jersey show in June 2026 ([Card Codex](https://cardcodex.com/insights/should-you-insure-your-pokemon-card-collection/)). A dated PDF with photos and sourced prices costs us little to build and adds real value to Pro. Plain CSV export should stay free: paywalling it is called "greedy" in competitor reviews.

**Investor data tier (niche 5).** The money is real in sports: Card Ladder Pro is $19.99/mo ([App Store](https://apps.apple.com/us/app/id1541535971)) and Market Movers Unlimited is $49.99/mo, partly for monthly calls with the hosts. In Pokémon, paid investing communities are small; one Skool group had 894 members ([Skool](https://www.skool.com/pokemon-investor-club-7687/about)). Our own September backtest also found that no buy rule beat random after fees over 1–3 months. That rules out selling "what to buy" signals. Selling data (indexes, sealed and pack EV) remains possible later.

**Net-proceeds router (niche 6).** The pain is concrete. One seller wrote "I refuse to pay $2 total for a 10 cent card," and orders of 5–99 cards were described as losing money ([Elite Fourum, Jan 2026](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)). The UPU envelope ban hurts EU sellers more than US ones ([Elite Fourum](https://www.elitefourum.com/t/new-2026-upu-rules-is-this-the-end-of-international-singles-on-cardmarket-ebay-and-tcgplayer/60297)). Small sellers won't subscribe for this. It belongs with the marketplace and buylist plan, where revenue comes from a take rate.

**Attendee-to-vendor connection (niche 7).** This is Ekalight's most distinctive asset. VendorDex charges for featured listings and Vendy shows which vendors are setting up, so others see the same opening. But there is no evidence of payment beyond bundled vendor tiers.

**JP landed cost (niche 8).** Real friction exists: per-item proxy fees, consolidation caps, $20–60 shipping ([Elite Fourum, Aug 2025](https://www.elitefourum.com/t/japan-proxy-service-for-many-small-items/57913)). It is a small audience with no sign anyone pays. Better as a free acquisition feature.

## Don't bother: loud pains that don't pay or don't fit

**Restock alerts.** This is the largest paid category: PokeNotify reached 1,318 ratings in about 3.5 months at $9.99 ([App Store](https://apps.apple.com/us/app/id6772830132)). But it is a different business:
- Its value depends on dense local networks. "for smaller towns there is just no one else on there… I'm paying to do the work" (CCN, 2026-11-09).
- It drifts toward botting. "pay subscription > get spammed with botting advertisements > pay for botting mentorship" ([CCN, App Store, 2026-11-17](https://apps.apple.com/us/app/id1609983545)).
- Earlier research already marked scalper-adjacent work as a don't.

**AI grade predictions.** Same low-trust tier as above. Sell measured inputs and economics, never a predicted grade.

**Trade calculators and master-set checklists as paid features.** Collectr's Trade Analyzer and PokeScope are free ([Collectr](https://getcollectr.com/trade); [PokeScope](https://pokescope.app/tools/)). Free master-set guides are everywhere ([TCG Stacked](https://www.tcgstacked.com/articles/pokemon-master-set-tracker)). Keep ours free, for retention.

**Scam protection, escrow and fake detection.** Scams are shifting toward chargebacks against shops and fake storefronts ([News12](https://brooklyn.news12.com/nj-small-businesses-say-pokmon-card-chargeback-scam-has-cost-them-thousands-of-dollars); [Value Added Resource](https://www.valueaddedresource.net/fake-pokemon-card-stores-target-collectors/)). A front-photo app can't solve them and takes on liability by trying.

**Any cap on scanning, or paywalling your own collection.** Ludex's August 2026 flip drew "Having to subscribe to see your own collection is ridiculous" ([App Store, 2026-08-09](https://apps.apple.com/us/app/id1616691213)). Collectr's scan cap is the top complaint in its category.

**Whatnot live-seller tooling.** Whatnot is building break tools, CSV export and Shopify sync itself ([Whatnot help](https://help.whatnot.com/hc/articles/26596362677389)).

**Budget trackers.** Weak demand signal; no paid examples.

**Paid investing Discords.** These sell the hosts' personality, not software.

## Recommended first paid offer: Ekalight Pro at $5.99

**Price.** **$5.99/mo or $49.99/yr**, with a 7-day free trial and a **$99 "founding collector" lifetime** for a limited window. This sits inside the band users accept ($4.99–7.99/mo; $40–100/yr; lifetimes cluster at $99–120 across Shiny, Dex and Cardbase, per the [App Store listings](https://apps.apple.com/us/app/id6593663349)). It is just under Collectr Pro ($7.99/mo, $59.99/yr) ([App Store](https://apps.apple.com/us/app/id1603892248)).

**What stays free, permanently:** unlimited scanning, the full collection, all prices with sources, CSV export, the single-card "worth grading?" verdict, the event guide, and a small watchlist quota.

**What Pro adds:**
1. **Grading planner.** Every grader's current fee and wait time, population-aware expected value, and a "best candidates in my collection" ranked list for a submission.
2. **Quantity-gated monitoring.** Unlimited watched cards with targets and deal alerts, plus the "since you watched" chart already planned as premium.
3. **Insurance inventory PDF.**

**Two design rules from the evidence:**
- **Avoid a hard paywall before showing any value.** CCN, which shows "Subscription Required" at launch, sits at 4.32★. PokeNotify, with a free tier and trial, sits at 4.81★.
- **Make paid features reliable before charging.** Most "not worth it" reviews are about paid features that fail or subscriptions that aren't recognized, not about price ([competitor reviews, Sept–Nov 2026](https://itunes.apple.com/us/rss/customerreviews/id=1541535971/sortBy=mostRecent/json)).

**Optional add.** A family seat for about $3–5. One Card Ladder parent offered unprompted to pay "+$5 a month for each additional family member."

**Vendor tier.** Hold it. If 5 or more of about 10 interviewed vendors call pricing buys painful, test **Vendor at $19.99/mo or a $9.99 show-weekend pass**, priced under DeckTradr Pro ($24.99/mo).

## Conclusion

The hobby has split what it treats as free from what it pays for. Card identity and price are free now. Money goes to *decisions with money attached* (grade or not, what to offer, when to buy) and to *volume* (many cards watched, many alerts, many items tracked). Ekalight's free unlimited scanning is a growth asset, not something to charge for. Its paid edge is the data it joins behind the scan: per-grade prices with population, source-labeled comps, and a filtered eBay feed.

PSA's 2026 problems opened a window where a sober grading planner fills a real gap. It needs to be honest about fees, wait times and the case for not grading. The risk is that the window closes as PSA clears its backlog. That argues for shipping the planner and paywall quickly, at a price low enough to learn from, and treating the vendor business as a separate bet that needs interviews before any build.

What would change this ranking is Reddit. A manual pass on r/PokemonTCG, r/PokeInvesting and r/pkmntcgtrades, searching "is there an app", "would pay" and "worth grading", could raise or lower niches 1, 2 and 4 more than any other single input.

---

## Appendix A: Evidence notes per niche

**1. Grading planner.**
- Fee timeline: PSA increases of 2026-02-10 ([forum](https://forums.collectors.com/discussion/1120795/another-price-increase-with-less-service)).
- Value pause: 2026-06-02 ([iCv2](https://icv2.com/articles/news/view/62495/psa-will-temporarily-shut-down-value-grading-tiers)).
- Regular service estimate went from 30–40 to 70–80 business days ([SI](https://www.si.com/collectibles/psa-extends-turnaround-times-amidst-regular-service-surge)).
- Standard tier at $59.99 from 2026-09-14 ([SCD](https://www.sportscollectorsdaily.com/psa-to-launch-new-59-99-standard-grading-option-sets-european-launch/)).
- Premier is $599/card ([iCv2](https://icv2.com/print/article/63751)).
- GameStop PSA service is $39.99/card plus $9.99 per submission (secondary; [thepricer](https://www.thepricer.org/how-much-does-gamestop-psa-grading-cost/)).
- CGC bulk is about $17 with a 120-day wait (search snippet only).
- PSA Collectors Club rose from $99 to $149/yr; Premium is $199 and reportedly bundles Card Ladder Pro ([pregradecards](https://pregradecards.com/blog/collectors-club-worth-it-2026)).
- **Conflicts:** whether Value reopened on Oct 29, and whether at $39.99, rests on snippets and secondary sources only.

Build delta for Ekalight:
- a dated, sourced fee and turnaround table for PSA, CGC, BGS and TAG;
- break-even shown per grader;
- wait time shown as months with a "price could move" note;
- gem rate where population data exists;
- a collection-wide "submission candidates" list.

Keep the copy as "comps and net," not advice.

**2. Monitoring.** Reference prices:
- Market Movers $9.99 / $24.99 / $49.99 ([site](https://www.marketmoversapp.com/));
- PokeData Gold $7.99/mo or $79.99/yr with 20 alerts ([App Store](https://apps.apple.com/us/app/id6504906730));
- MTGGoldfish $5.99 ([site](https://www.mtggoldfish.com/premium));
- ManaBox PRO $2.49/mo ([App Store](https://apps.apple.com/gb/app/manabox-mtg/id1460407674)).

Internal constraints: about 4 eBay scans per watched card per day; a 5,000/day eBay quota; the 12% threshold is uncalibrated; push alerts need a native build.

**3. Vendor toolkit.** See the vendor-app table in the source notes. Shop software sits much higher:
- BinderPOS $100–150/mo plus 2.5% ([TCGplayer](https://seller.tcgplayer.com/articles/unlocking-the-power-of-binderpos-understanding-the-fee-structure/));
- SortSwift $49.99/mo ([SortSwift](https://sortswift.com/pos));
- TCGplayer Pro fee cap raised to $75/order in Feb 2026 ([help](https://help.tcgplayer.com/hc/en-us/articles/115003242688-TCGplayer-Pro-Pricing)).

Note: the September doc's figures of "Vendilot $20/mo" and "DeckTradr ~$30/mo" are superseded by the current store prices: Vendilot Collector+ $5.99, DeckTradr Pro $24.99.

**4. Insurance.**
- Collectibles Insurance Services: about $175/yr for $25k and $550/yr for $100k (older figures; [SCD](https://sportscollectorsdigest.com/news/are-your-sports-collectibles-insured)).
- The Texas Department of Insurance warns that homeowners policies cap collectibles ([TDI](https://www.tdi.texas.gov/tips/collectibles-why-you-may-need-extra-insurance-coverage.html)).

**5. Investor tier.**
- PokeInvesting prices 59,596 cards plus sealed with cost-basis P/L ([site](https://www.pokeinvesting.com/)).
- Paid sealed ROI spreadsheet ([Payhip](https://payhip.com/b/uf78p)).
- 130 Point $9.99–24.99 ([App Store](https://apps.apple.com/us/app/id6504721152)).

**6. Sell-side fees.**
- eBay trading-card final value fee 13.25% up to $7,500 ([SCD](https://www.sportscollectorsdaily.com/ebay-temporarily-cutting-final-value-fees-higher-value-trading-cards/)).
- PSA Vault/eBay consignment 16% under $100 down to 7% over $5k ([SCD](https://www.sportscollectorsdaily.com/psa-ebay-fixed-price-listings/)).
- Goldin and Fanatics: 0–12% seller fee plus 15–20% buyer's premium ([RipCompass](https://www.ripcompass.com/vaults/fanatics-collect/)).

**7. Attendee ↔ vendor.** VendorDex (paid featured listings), Vendy (RSVP), Vendilot (collector code that shows customers' lists on the vendor's phone). Store links are in niche 3. Shows are going mainstream: NPR, 2026-01-02, "maybe skip stores and try a card show" ([NPR](https://www.npr.org/2026/01/02/nx-s1-5607106/hunting-for-pokemon-cards-maybe-skip-stores-and-try-a-card-show)).

**8. JP and other games.**
- One Piece apps paywall the scanner and CSV export (Log Pose, [App Store](https://apps.apple.com/us/app/id6720759559)).
- Lorcana trackers show missing or $0 prices on new sets ([CardNexus](https://cardnexus.featurebase.app/p/lorcana-card-prices-not-shown); [TCG Stacked](https://www.tcgstacked.com/es/articles/tcg-stacked-ios-v1-1-1-update)).
- The lesson that carries over: show "no price" honestly instead of $0 or an AI guess.

## Appendix B: What collectors pay today (reference prices, App Store, 2026-11-29)

| Product | Paid price | What the paywall gates |
|---|---|---|
| Collectr Pro | $7.99/mo, $59.99/yr | Scans beyond about 30–35, filters, export |
| Shiny Pro | $4.99–7.99/mo, $59.99/yr, lifetime $99.99–119.99 | Extras; scanning unlimited and free |
| Dex+ | $3.99–4.99/mo, $34.99–44.99/yr, lifetime $109 | Extras |
| HoloDex | $4.99/wk to $49.99/yr | AI grading |
| Ludex | $3.99–24.99/mo | Viewing the collection, since Aug 2026 |
| CollX | Pro $9.99/mo; Gold $24.99/mo | Collection size, export, marketplace credits |
| PriceCharting | $5.99/mo, $59.99/yr | Data depth |
| Card Ladder Pro | $19.99/mo, $199.99/yr | Sales data, scanning |
| Market Movers | $9.99 / $24.99 / $49.99 | Items, alerts, indexes, host calls |
| DeckTradr Pro | $24.99/mo, $199.99/yr | Vendor POS, finance |
| PokeNotify | $9.99 | Online restock alerts |
| CCN | $14.99–19.99/mo, lifetime $129.99 | Everything (hard paywall) |

## Appendix C: Method and confidence

**Sources.** Three research note sets compiled 2026-11-29:
- Pokémon community pains;
- paid products and willingness to pay;
- adjacent hobbies.

They build on the 2026-09-09 competitor research (about 2,100 store reviews) and the 2026-09-24 problem-discovery doc. Where the new notes disagree with the September docs (vendor app prices), the new notes win.

**Reddit was unreachable in every pass.** Search and fetch tools reported the domain as inaccessible. As a result:
- (a) there are no Reddit "I wish there was an app" or "I'd pay for" quotes;
- (b) how often each pain appears is estimated from Elite Fourum and PokéBeach threads, news, and app reviews, which skew toward older, serious and higher-spending collectors;
- (c) young, casual and parent buyers are under-represented, along with r/PokeInvesting's investor crowd (described secondhand as about 600k weekly visitors, unverified).

**Other gaps:**
- No conversion or churn benchmarks exist for any of these apps.
- Member counts for paid Discord groups come from affiliate SEO pages.
- Google Play prices were not re-checked.
- PSA's October Value reopening is unconfirmed.

**Before committing,** run a manual Reddit pass and check our own PostHog data: which users open the grading section, how many watch more than 5 cards, and who scans 100+ cards on show days.
