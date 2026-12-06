# Pokémon TCG community pain points (2026), for app-solvable niches

Researched 2026-11-29. **Big caveat on method:** reddit.com is blocked for this research agent's search and fetch tools (the API returned "domains not accessible to our user agent"). So there are **no Reddit quotes or snippets here**, even though the brief asked for them. Evidence comes from Elite Fourum threads I fetched and read, PokéBeach forum snippets, news coverage (SI, iCv2, NPR, News12), app-store and aggregator review snippets, and vendor or blog pages. Blogs and vendor pages are marked as such. The frequency counts are **thread counts in this sample**, not measured volumes. Prior research is not repeated here: docs/problem-discovery-research-2026-09-24.md (show pricing, vendor offers, "did I get cooked") and docs/competitor-research-...-2026-09-09.md (app complaints, Collectr scan cap, JP gaps).

**Ranked map (my judgment, combining how often a pain showed up, how fresh it is, and whether an app can actually fix it)**

| # | Pain | 2026 evidence seen | App-solvable? | Paid today? |
|---|---|---|---|---|
| 1 | Grading decisions under the 2026 PSA crisis (fees +$5, 95–160 day Value queues, Value tier paused Jun 2–Oct 29, #NoPSAMay) | 6+ news items, 1 E4 thread | Yes, as a decision tool (grade or not, which grader, expected value after fees and wait) | People pay graders; no paid decision tool seen |
| 2 | Shipping and fee economics of selling singles (TCGplayer small orders lose money; the 2026 UPU ban on goods in envelopes kills cheap international tracked mail) | 2 E4 threads (Jan 2026), plus older ones | Partly (a net-proceeds and route-to-best-channel calculator) | No |
| 3 | Fragmented collection tracking: language variants, sealed, decks and graded items need 2–4 apps plus Excel | E4 (2025), PokéBeach 2026 new-tracker threads, app reviews | Yes | Collectr Pro exists; free OSS trackers keep launching |
| 4 | Restock and deal alerts, which people already pay for (Discord/Whop $6–10/mo) | Many vendor pages; one large free Discord (46k members) | Yes, but crowded and bot-adjacent | **Yes, paid** |
| 5 | Show buying fairness (what to pay, haggling norms) | NPR Jan 2026, blogs | Yes (already in the prior doc) | No |
| 6 | Trade fairness (trade calculators; arguing over the "80% rule") | Collectr Trade Analyzer, PokeScope, blogs | Yes, but already done by Collectr | No |
| 7 | Scams in remote deals and trades (F&F payments, chargebacks against shops, fake stores) | 2026 Bitdefender, News12, TCGTalk | Partly (reputation, escrow); hard | No |
| 8 | Buying Japanese cards: proxy fees, consolidation, 15% US duty (unverified) | E4 Aug 2025, store blogs 2026 | Yes (a landed-cost calculator) | Proxies charge fees |
| 9 | Insurance and valuation records | Insurer and blog pages; 2026 robbery after a NJ show | Yes (an exportable inventory report) | Insurers yes; no tool seen |
| 10 | Budget and overspending (FOMO, cracking packs) | 2026 consumer and blog pieces | Yes (spend tracking), weak demand signal | No |
| 11 | Master-set definitions and variant tracking | Many free guide sites (pokecottage, tcgstacked, binderforge) | Yes, but heavily served for free | No |

---

## Q1. What do collectors keep complaining about or asking for in 2026 (tools, pricing, selling, buying, trading, tracking)?

### Takeaway
The freshest and most heavily reported 2026 pain is **grading**: the PSA price hike, a backlog of 10–14M cards, the paused Value tier and the #NoPSAMay boycott. Next is the **cost of selling and shipping singles**, made worse by the UPU envelope ban that took effect Jan 1, 2026. Tracking stays fragmented across apps and spreadsheets, and that complaint has not changed.

### Cited Findings
**Grading (the 2026 crisis)**
- PSA paused its Value grading tiers from June 2, 2026, until the backlog halved to about 5M cards. Early reports put the backlog near 10M; a June 9 update put it near 14M — [SI](https://www.si.com/collectibles/psa-backlog-falls-12-million-means-card-grading-2026); [iCv2](https://icv2.com/articles/news/view/62495/psa-will-temporarily-shut-down-value-grading-tiers); [StarCityGames](https://articles.starcitygames.com/news/psa-shuts-down-value-card-submissions-following-massive-demand-surge/)
- PSA's Regular service estimate moved from 30–40 to 70–80 business days with no price change. Value Bulk was listed at 140–160 days in May 2026 — [SI](https://www.si.com/collectibles/psa-extends-turnaround-times-amidst-regular-service-surge); [Misprint 2026 guide](https://www.misprint.com/posts/how-long-does-psa-grading-take-2026)
- PSA reopened the Value tier on Oct 29, 2026 (per search snippet; not confirmed from a primary PSA page) — [SI coverage via search](https://www.si.com/collectibles/major-hobby-news-psa-confirms-extended-grading-pause)
- #NoPSAMay (article dated May 8, 2026) was a boycott of PSA for all of May. Grievances: every tier up a flat $5; Value Bulk at 95 business days in some queues; "regrade and buyback fraud allegations"; consistency questions. The article claims PSA-slab eBay listings softened 10–20% and that Beckett/SGC submissions rose about 15% (no source given for either figure). Quote: "A nice raw EX-MT card is often a better buy than paying a $35 grading premium for a PSA 6 holder." — [The Card Shop Finder](https://thecardshopfinder.com/blog/nopsamay-2026-psa-boycott-explained-20260508/)
- Alternatives: CGC bulk at $17/card with a 120-day turnaround (snippet) — [search summary of SI/iCv2 coverage](https://www.si.com/collectibles/psa-backlog-falls-12-million-means-card-grading-2026). E4 sellers in Jan 2026 cite "PSA would be 25/card" and "$18.99 per card without factoring in shipping" against Fanatics CGC at about $10 — [Elite Fourum, Jan 6–7 2026](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)
- GamesRadar headline: "Pokémon card fans seem to agree that card grading culture sucks and makes the hobby a lot less enjoyable" (the body could not be read; date unknown) — [GamesRadar](https://www.gamesradar.com/tabletop-gaming/pokemon-card-fans-seem-to-agree-that-card-grading-culture-sucks-and-makes-the-hobby-a-lot-less-enjoyable/)

**Selling and shipping economics**
- "Staying profitable on TCG Player?" (started Jan 6, 2026): a 50-card, $5 free-shipping order means "$4.70+ on postage alone"; "I refuse to pay $2 total for a 10 cent card"; orders of 5–99 cards described as losing money; bulk lots "might take weeks"; "Lots of people out there are saying it's 'not worth it.'" Tools named: TCGplayer, eBay lots, Discord buy/sell servers (Lowpopping). Nobody asked for software. — [Elite Fourum](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)
- "New 2026 UPU Rules: Is This the End of International Singles…" (Jan 21–22, 2026): Cardmarket removed its envelope options. Spain: "15€ for the cheapest tracked package"; Germany: tracked letter €4.95, but a small parcel €15.99 untracked or €26.49 tracked; Finland: tracked from €16 with a 20g cap. "Too expensive to ship untracked, too cheap to charge for tracked shipping." — [Elite Fourum](https://www.elitefourum.com/t/new-2026-upu-rules-is-this-the-end-of-international-singles-on-cardmarket-ebay-and-tcgplayer/60297)
- Older E4 threads (2024–25) repeat the channel-choice debate: eBay for bulk lots and graded cards, TCGplayer for singles, plus speculation about fees after TCGplayer joined eBay — [Best place to sell cards](https://www.elitefourum.com/t/best-place-to-sell-cards/43614); [TCGPlayer price manipulation](https://www.elitefourum.com/t/tcgplayer-price-manipulation/37944); [JP singles TCGplayer vs eBay](https://www.elitefourum.com/t/selling-japanese-singles-on-tcgplayer-vs-ebay/41894)

**Tracking and pricing apps**
- E4 "Does anybody use portfolio management apps?" (Mar 12–13, **2025**): "I just want to keep track of my cards without being offered an auction at every step"; "not being blanketed in ads"; Collectr "doesn't have everything", so a separate Excel file is still needed; wants per-card language selection limited to languages that actually exist ("would be a HUGE help"); Dex not on Android; sealed and deck collections not tracked; "i use a combination of the 4 platforms." Nobody confirmed paying for an app. — [Elite Fourum](https://www.elitefourum.com/t/does-anybody-use-portfolio-management-apps-collectr-pokellector-alt-etc/54766)
- Collectr reviews (aggregator): Jun 23, 2026, "A lot of the prices were inaccurate", missing high-end cards with no manual add; EU users say "only english prices are displayed"; "PSA is the only ones listed." Rated about 4.8–4.9 overall — [JustUseApp](https://justuseapp.com/en/app/1603892248/collectr-tcg-collector-app/reviews)
- New 2026 PokéBeach threads show people still building their own trackers: a free open-source tracker with Cardmarket and TCGplayer prices, and BinderWiz, built "because they didn't find apps offering detailed Cardmarket pricing" (dates partly uncertain) — [TrackMyDex thread](https://www.pokebeach.com/forums/threads/free-and-open-source-pokemon-tcg-collection-tracker-with-live-market-prices.157052/); [BinderWiz thread](https://www.pokebeach.com/forums/threads/finally-an-app-with-detailed-cardmarket-prices.156834/)
- App Store search for "is there an app" returns 15+ scanner and tracker apps (Rare Candy, Scanémon, Pokex, Pikadex, DittoDex, TCG Trax, Route 25 "Collector Social", DeckTradr…). One Rare Candy reviewer: EN/JP scan fine, "Korean or Chinese, not so much" — [App Store: Rare Candy](https://apps.apple.com/us/app/1608616408); [Route 25](https://apps.apple.com/us/app/-/id6755665546); [DeckTradr](https://apps.apple.com/ca/app/decktradr/id6748241256)

### Inferences
- Grading is the pain that *changed* in 2026. A "should I grade, and where?" decision tool (raw vs graded spread minus fees, shipping and months of waiting, compared across PSA, CGC, BGS and SGC) matches current frustration better than another scanner would.
- Seller fee and shipping pain is real, but it falls mostly on small sellers with low willingness to pay. The UPU change mostly hurts EU and international sellers, so it matters less to a US-first app.
- Tracking complaints are unchanged from earlier years: language variants, sealed, decks and graded items in one place, without ads or auction pushes.

### Gaps
- No Reddit evidence (blocked). Real frequency on r/PokemonTCG, r/pokemoncards and r/PokeInvesting is unknown.
- The GamesRadar article body was unreadable, and its date is unknown.
- PSA's Oct 29 reopening comes from a search snippet only.

---

## Q2. Specific probes

### Takeaway
**Restock alerts are the one area where people clearly pay today**: $6–10/mo Discord/Whop groups with hundreds of reviews. The rest are served by free calculators, guides and spreadsheets, or not served at all (landed-cost math for Japanese imports, insurance inventory, grading EV).

### Cited Findings
**Restock and deal alerts**
- Paid restock groups: Poke Alerts $5.99/mo (about 585–624 reviews; the counts conflict between pages), PokeFinder $6.99/mo (100+ retailers in US/UK/CA/AU), Poke Signals $9.99/mo (alerts plus "retail botting guides"), PokeNotify about $7.99/mo (Trustpilot 2.2/5 from 8 reviews, per a competitor's comparison page). Free: RestockR Discord with 46,172 members and a premium tier for faster alerts (Pokémon Center, Costco, Sam's); TrackaLacker free app with paid tiers. All of these are vendor or affiliate pages — [tcgdropradar](https://tcgdropradar.com/); [TrackaLacker comparison](https://www.trackalacker.com/articles/news/pokenotify-vs-trackalacker-in-2026); [RestockR Discord](https://discord.com/servers/pokemon-restock-alerts-restockr-1348719595619614743); [Whop review page](https://sites.google.com/view/whopreviews/pokealerts)
- Deal alerts for singles: eBay saved searches remain the free baseline but match only on keywords and price, not "below market" — [eBay help](https://www.ebay.com/help/buying/search-tips/saved-searches?id=4051); [Delightful TCG guide](https://www.delightfultcg.com/blogs/articles/best-pokemon-card-price-alert-tools-for-sniping-deals). Indie "underpriced eBay listing" finders exist (Jimmy's Pokémon Deal Finder, which started as a personal script; PokeCollectr; Discord bots claiming 6M scraped sales). All claims are unverified — [Product Hunt: Jimmy's](https://www.producthunt.com/p/jimmy-s-deal-finder/jimmy-s-pokemon-deal-finder); [Product Hunt: PokeCollectr](https://www.producthunt.com/p/pokecollectr-tcg-market-watch/pokecollectr)
- E4 sellers advise "set notifications on wanted items" as a buying tactic (Jan 2026) — [Elite Fourum](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)

**Card shows**
- NPR (Jan 2, 2026): "Hunting for Pokémon cards? Maybe skip stores and try a card show", which shows shows going mainstream — [NPR](https://www.npr.org/2026/01/02/nx-s1-5607106/hunting-for-pokemon-cards-maybe-skip-stores-and-try-a-card-show)
- Rules of thumb (blogs): dealer cash offer about 60–70% of market, trade credit 70–80%; show singles priced 5–10% under TCGplayer market; "vendors often price cards high knowing you're going to negotiate" — [Card Codex](https://card-codex.com/blog/how-to-negotiate-good-deals-at-card-shows); [CoolStuffInc, Apr 13 2026](https://www.coolstuffinc.com/a/romanfusco-seo-04132026-four-tips-for-your-first-pokemon-card-show); [Skool vendor community](https://www.skool.com/pokemon-tcg-business-6081/best-lessons-for-vending-pokemon-at-local-card-shows)
- Theft risk: two collectors robbed at gunpoint after a NJ card show in June 2026 (reported by Card Codex) — [Card Codex](https://cardcodex.com/insights/should-you-insure-your-pokemon-card-collection/)

**Trading**
- Trade calculators already exist: Collectr Trade Analyzer ("tells you exactly who the trade favors, down to the dollar", with a cash balancer) and PokeScope (free). A blog says the "80% rule" for trade value "split the community" with "lengthy Reddit threads" — [Collectr Trade](https://getcollectr.com/trade); [PokeScope tools](https://pokescope.app/tools/); [Card Codex 80% post](https://card-codex.com/blog/pokemon-card-trade-80-percent-value-explained)
- TCG Pocket (the digital app): the trade system is criticized because "you can't see other people's wishlists" (older thread, date uncertain) — [PokéBeach](https://www.pokebeach.com/forums/threads/trading-now-available-in-%E2%80%9Cpokemon-tcg-pocket-%E2%80%9D-full-details.155660/)

**Scams**
- 2026: authorities warned of e-commerce scams around the "Mega Evolution – Ascended Heroes" release (Jan 2026) — [Bitdefender](https://www.bitdefender.com/en-gb/blog/hotforsecurity/pokemon-card-scams-2026). Fake Shopify card stores advertise through paid ads — [Value Added Resource](https://www.valueaddedresource.net/fake-pokemon-card-stores-target-collectors/). NJ shops report a credit-card chargeback scam "costing them thousands" — [News12](https://brooklyn.news12.com/nj-small-businesses-say-pokmon-card-chargeback-scam-has-cost-them-thousands-of-dollars). A Singapore advisory lists F&F payment requests as a top tactic — [TCGTalk](https://tcgtalk.com/blog/singapore-pokemon-card-scammer-alert-safety-guide). Older E4: "PayPal friends and family not as safe as you think" — [Elite Fourum](https://www.elitefourum.com/t/paypal-friends-and-family-not-as-safe-as-you-think/30229)

**Japanese and Asian buying**
- E4 (Aug 13–15, **2025**): proxy fees per item and per store add up across about 20 cheap listings; Buyee "300 yen per item"; Doorzo cart coupon but a "10 items" cart cap and consolidation free only for the first 10; ECMS unavailable if any item is under ¥500; Buyee shipping $20–60 to the US — [Elite Fourum](https://www.elitefourum.com/t/japan-proxy-service-for-many-small-items/57913)
- Proxy fees reported inconsistently (¥300/item, ¥500/order, ¥350–800/listing). One store blog says the US trading-card duty is 15% as of June 2026 (unverified against CBP) — [Japan Landed](https://japanlanded.pages.dev/articles/buy-pokemon-cards-from-japan/); [Samurai Sword Tokyo](https://samuraiswordtokyo.com/de?p=85066)

**Sealed investing**
- Tools are already commercial: PokeInvesting.com prices 59,596 cards plus sealed with per-item cost-basis P/L; one seller charges for a sealed ROI spreadsheet on Payhip; PokemonPriceTracker publishes booster-box ROI posts. A PokeInvest digest describes r/PokeInvesting as having about 600k weekly visitors (unverified) — [PokeInvesting](https://www.pokeinvesting.com/); [Payhip sheet](https://payhip.com/b/uf78p); [PokeInvest digest Apr 2026](https://www.pokeinvest.io/pokeinvesting); [PPT booster box ROI 2026](https://www.pokemonpricetracker.com/blog/posts/booster-box-roi-2026-which-sets-are-most-profitable)

**Insurance and valuation**
- Homeowners policies cap collectibles (blogs say $1,000–2,500 but give conflicting, unsourced figures). Specialist insurers (Collectors' Choice, Collectibles Insurance Services) skip appraisals **but require the owner to keep their own inventory** — [collectinsure](https://collectinsure.com/pokemon-insurance/); [Delightful TCG](https://delightfultcg.com/blogs/articles/how-to-insure-a-valuable-pokemon-card-collection); [Texas Dept of Insurance](https://www.tdi.texas.gov/tips/collectibles-why-you-may-need-extra-insurance-coverage.html). E4 "Collection Appraisals for Insurance" (older) — [Elite Fourum](https://www.elitefourum.com/t/collection-appraisals-for-insurance/40785)

**Set completion and master sets**
- Many free trackers and guides: TCG Stacked prices each missing print at its finish; tcgwatchtower shows master-set totals (Twilight Masquerade about $1,158 as of Oct 26 2026); pokecottage and binderforge publish binder layouts. Sites disagree on what a "master set" includes (promos, stamps, ball patterns) — [TCG Stacked](https://www.tcgstacked.com/articles/pokemon-master-set-tracker); [tcgwatchtower](https://tcgwatchtower.com/pokemon/sets/scarlet-violet/twilight-masquerade/master-set); [pokecottage](https://pokecottage.com/pokemon-master-set-guides); [BinderForge](https://www.binderforge.com/?p=295)
- E4 2026 goals threads are full of personal master-set and language goals (e.g., "97% complete in-hand for their all-language Slow collection") — [E4 2026 goals](https://www.elitefourum.com/t/what-are-your-2026-collecting-goals/59481?page=13)

**Budgeting**
- TCGTalk (Apr 2026): "Pokémon card prices having nearly doubled compared to just a couple of years ago"; social pressure from group chats; suggests capping Pokémon at 15–20% of hobby spend. A syndicated US consumer TV segment ("Don't Waste Your Money", 30th anniversary) advises singles over packs. Geeky Domain: cracking boxes is "the fastest way to blow a budget" — [TCGTalk money pits](https://tcgtalk.com/blog/5-biggest-money-pits-singapore-pokmon-collectors-must-avoid-1775382584459); [News5 Cleveland](https://www.news5cleveland.com/dont-waste-your-money/secrets-to-save-on-pokemon-cards-as-the-franchise-turns-30); [Geeky Domain](https://geekydomain.com/blogs/guides/collecting-modern-pokemon-on-a-budget)

### Inferences
- **People pay for speed in restocks, not for information.** Paid alerts work because the money is in being first to MSRP stock. That is scalper-adjacent (botting guides), which the earlier research flagged as a "don't". Price-drop alerts on cards people want are free or cheap almost everywhere.
- Trade calculators and master-set trackers are already free and commodity; they are not a wedge.
- Underserved and cheap to build: (a) grading EV across all four graders, including turnaround; (b) a landed-cost calculator for JP imports (proxy fee + consolidation + shipping + duty); (c) an insurer-ready inventory export (insurers explicitly put the inventory burden on the owner).
- Scam avoidance has shifted toward shops (chargebacks) and fake storefronts. A collector app can only help at the edges.

### Gaps
- No direct evidence of willingness to pay for grading-EV, landed-cost or insurance-export tools. No posts saying "I'd pay for X" were found outside the restock groups.
- Restock group sizes and review counts come from affiliate pages with conflicting numbers.
- No 2026 data on how many people use eBay saved searches.

---

## Q3. "I wish there was an app that…" / "is there an app for…" posts, and paying for tools

### Takeaway
Without Reddit access I found **no clean 2026 "I wish there was an app" quotes**. The closest are E4 (2025) wishes for language-aware variant dropdowns, sealed and deck tracking, and no ads or auction pushes, plus PokéBeach builders saying they made their own trackers because of missing Cardmarket pricing. Evidence of paying is limited to restock alert subscriptions, Collectr Pro, a paid sealed spreadsheet, and grading-service memberships.

### Cited Findings
- "Having it only have the languages the card is available in on the drop-down would be a HUGE help"; "I would use solely Dex if it was available on android" (Mar 2025) — [Elite Fourum](https://www.elitefourum.com/t/does-anybody-use-portfolio-management-apps-collectr-pokellector-alt-etc/54766)
- In the same thread, one user asked whether the apps were "all free… or is there an implied paid tier", and nobody answered — [Elite Fourum](https://www.elitefourum.com/t/does-anybody-use-portfolio-management-apps-collectr-pokellector-alt-etc/54766)
- BinderWiz was built because its makers "didn't find apps offering detailed Cardmarket pricing" — [PokéBeach](https://www.pokebeach.com/forums/threads/finally-an-app-with-detailed-cardmarket-prices.156834/)
- Paid tools observed: restock Discords at $5.99–9.99/mo — [tcgdropradar](https://tcgdropradar.com/); a paid sealed ROI spreadsheet — [Payhip](https://payhip.com/b/uf78p); PSA Collectors Club membership referenced in seller math — [Elite Fourum](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)
- Complaints about Collectr's free-tier scan limits come from an AI-generated audit page, so they are weak evidence (prior research already covers this from primary reviews) — [Marlvel](https://marlvel.ai/api/llm/apps/reference/collectr-tcg-collector-app)

### Inferences
- In 2026, people mostly react to the "is there an app" question by *building* one (indie trackers, deal finders, calculators). Supply is high and willingness to pay is low for general tracking. Money shows up where time-sensitivity pays off (restocks), or among sellers and vendors (prior doc).
- For a scanner app, the 2026-specific openings are a **grading verdict that accounts for the PSA backlog and fees** and **exports that turn the collection into something useful** (insurance inventory, net proceeds by selling channel). Both reuse identification plus pricing the app already has.

### Gaps
- Reddit is the main source for "I wish there was an app" posts, and it could not be read. A human pass on r/PokemonTCG, r/PokeInvesting and r/pkmntcgtrades with queries like "is there an app", "wish there was", "would pay" is needed to confirm frequency.
- No YouTube title or description pass was done (out of tool budget).
