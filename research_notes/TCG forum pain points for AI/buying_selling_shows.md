# Forum pain points: buying, selling, trading and card shows (TCG collectors, non-Reddit)

Scope note: about 20 search and fetch calls. Elite Fourum (Discourse; its `.md` thread endpoints fetch cleanly) gave the deepest primary evidence. Collectors Universe gave one older (2014) show thread. Net54 returned 403, so only search snippets are available for it. **No usable threads were retrieved from Blowout Forums, PokeBeach, Sports Card Forum, or TCGplayer Infinite comments** (see Gaps). The "recurrence" counts below count distinct threads I actually read or saw quoted in snippets, not forum-wide frequency.

Recurrence legend: **[N threads]** = number of distinct forum threads in this research where the pain point appears.

---

## 1. Pricing in the moment: fair value, conflicting comps, condition

### Takeaway
"What is this actually worth right now, in this condition?" is the single most recurring friction. It shows up in 6 threads. Collectors distrust TCGplayer Market Price for thin or old cards and fall back to eBay solds. They then don't know how to aggregate those solds, and condition has to be judged before any comp applies. Card Ladder and Pokellector are also called inaccurate.

### Cited Findings
- **[6 threads] TCGplayer market vs eBay sold, and which to trust:**
  - "should i trust tcgplayer or ebay for a price range?" (muttiepup, Mar 8 2026). Reply: "Something that old and transacts so little on tcgplayer - use ebay last solds" (eeveeteam) — [Elite Fourum: Should i go off tcgplayers "market price"?](https://www.elitefourum.com/t/should-i-go-off-tcgplayers-market-price/61087)
  - Aggregation confusion: "when i look at those sold, should i like take an average? like a guess?" (muttiepup). Replies: "The past several sales that are equivalent cards, as long as they are recent." (lyleberr) and "The more effort you spend to find comps the better." (packyman) — [same thread](https://www.elitefourum.com/t/should-i-go-off-tcgplayers-market-price/61087)
  - Condition gates the comp: "Before you even check TCGPlayer or ebay for last sales you need to first check the card's condition." (Parz, 2026) — [same thread](https://www.elitefourum.com/t/should-i-go-off-tcgplayers-market-price/61087)
  - Competitor tool criticism: "Card ladder is way off for some sets and is entirely broken for packs." (packyman, Mar 2026) — [same thread](https://www.elitefourum.com/t/should-i-go-off-tcgplayers-market-price/61087)
  - TCGplayer manipulation and distrust (thread began Nov 2022, posts into Jun 2023): "This is how easy it is to manipulate prices on TCGPlayer." / "there seems to be no safeguards or verification or correction." (bk2021); "How can we, as customers/readers trust the data presented to us" (enigma); "smart people should look at recent sales, not what TCGPlayer tells them the market price is." (eeveeteam, Jun 2023); "It disappears but their price graph doesn't change to reflect that." (bk2021, Jun 2023) — [Elite Fourum: TCGPlayer Price Manipulation](https://www.elitefourum.com/t/tcgplayer-price-manipulation/37944)
  - TCGplayer still anchors the market despite the distrust: "Many shops and individual sellers base their sale prices off of TCGPlayer market pricing for time efficiency." (enigma, 2022); "TCGPlayer is the only site presenting market value of raw cards in an easy and accessible manner" (bk2021, 2022) — [same thread](https://www.elitefourum.com/t/tcgplayer-price-manipulation/37944)
  - Pokellector price data: "the prices shown there arent really representative" / "how do you guys manage to find the right prices for Mint single cards?" (DjessyNL, Sep 2023) — [Elite Fourum: Keeping track of your collection](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
  - Show-side comps (2014, sports): "NONE of them are even close to accurate and asking me to buy/sell based on that price" (mtcards); "Inability or maybe unwillingness to price a card based on condition." (PMKAY) — [Collectors Universe: Dealers at shows? What's your number one turn off (2014)](https://forums.collectors.com/discussion/922247/dealers-at-shows-whats-your-number-one-turn-off)
- **Raw priced as graded** (recurs across sports forums): "he prices them according to what a PSA 8 or 9 would fetch." (bbuckner22, 2014) — [Collectors Universe 2014](https://forums.collectors.com/discussion/922247/dealers-at-shows-whats-your-number-one-turn-off). Search snippets of other Collectors Universe comments (undated) say "One of my pet peeves is when they want PSA prices for a raw card. If you want graded card prices, then get it graded!" — [CU comment](https://forums.collectors.com/discussion/comment/13467505) (snippet only, not fetched; the exact comment URL among the CU results is unverified). A Net54 search snippet describes dealers at the National pricing raw vintage "at what they guess the grade would be" ("What kind of crap is that?") — [Net54: Dealers' Pricing at the National](https://net54baseball.com/showthread.php?p=2346574) (403 on fetch; snippet only).
- **Same card priced far apart across booths:** Net54 snippet, Apr 2024: "Some cards being priced upwards of almost double what other dealers had the same card, same grade" — [Net54](https://net54baseball.com/showthread.php?p=2428623) (snippet only, not fetched).
- **No connectivity for comps at big shows:** "collectors and dealers have difficulty looking up comps on cards" because of sketchy show internet — [Sports Collectors Daily 2024 National preview](https://www.sportscollectorsdaily.com/2024-national-sports-collectors-convention-preview/) (trade press, not a forum).
- **Thin-market volatility, admitted by TCGplayer itself:** for a card almost a decade old, "it doesn't take many orders to reset its Market Price" — [TCGplayer seller blog price trends](https://seller.tcgplayer.com/blog/price-trends-pokémon-cards-climbing-in-price-06-23-2026) (snippet; the exact post among the series is unverified).

### Inferences
- **AI fit: HIGH.** A model can build a "comp verdict" for one card in one condition. It would reconcile TCGplayer market, eBay solds (dropping outliers, mismatched condition, graded-in-raw-search, and foreign or unconverted sales), recency and volume, then output a range with a confidence score and a plain-English reason ("only 2 TCGplayer sales in 90 days; eBay NM solds cluster at $X"). That is exactly the "take an average? like a guess?" question. A condition estimate from a scan (centering and corners from a photo) to choose NM vs LP comps is a further AI lever, but it carries a trust risk.
- **Closed-loop fit: MEDIUM-HIGH.** Action: scan a card at a booth. Payoff: a confidence-scored fair range plus "the vendor's sticker is 112% of market". Return reason: price-target alerts on the cards you scanned but didn't buy, so a scan at the show becomes a watch item. Ekalight already has scan → price, vendor deal mode (% of market), and watchlist/eBay under-market alerts. The new piece is a **confidence/explanation layer** and a **"scanned at show, didn't buy" auto-watch**.
- Coverage by competitors: TCGplayer app, Collectr, PriceCharting and Card Ladder all show one price, and Collectr and Card Ladder both draw accuracy complaints. None that I found explains *why* a price is what it is or flags a thin market. That is a differentiation opening.
- An offline/low-connectivity price cache for shows is a real need: National internet complaints, plus Ekalight's existing show mode.

### Gaps
- No PokeBeach, Blowout or TCGplayer Infinite comment threads were retrieved on this topic. I found no forum quotes specifically about PriceCharting or Rare Candy accuracy.

---

## 2. Card shows: vendor pricing (% of market), negotiation, finding cards, budget, follow-up

### Takeaway
Elite Fourum threads from 2025–2026 put a stable number on show economics: vendors buy and trade around **80% of market**, and sellers question why they should accept it. Negotiation is a source of anxiety for buyers ("total pushover") and of annoyance for vendors ("what's the lowest you'll go"). Browsing pain is about disorganised or unpriced inventory. I found almost no forum discussion of *finding which vendor has a card* or of post-show follow-up, which suggests either an unmet need or a non-need (see Gaps).

### Cited Findings
- **[3 threads] 80%-of-market as the norm, and resentment of it:**
  - "Just give me one good reason to sell for 80% of market???" (rainbowgym, Mar 10 2025) — [Elite Fourum: Any card show vendors here? would love to pick your brain](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
  - Vendor counterpoint: "I will happily take 80% in certain bulk deals. There's always an opportunity cost to holding inventory." (dylan, Mar 11 2025); "I am offered fewer collections and have to pay higher percentages on what I am given." (youngbambino, Mar 2025); "its such a slim margin business" (bulba) — [same thread](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
  - "vendors at shows generally do an 80% valuation on trades" (crindy, Dec 30 2025); "At shows I am often able to find people who are willing to buy my cards at 80%." (dragonwarrior) — [Elite Fourum: Baby's first card show](https://www.elitefourum.com/t/babys-first-card-show/59914)
  - Lopsided trade valuation: "usually I'm offered about 75%- 90% of last sold pricing, and their cards are valued at full market." (neverforget50in07, Dec 2023) — [Elite Fourum: Trading in the pokemon collecting community](https://www.elitefourum.com/t/trading-in-the-pokemon-collecting-community/45370)
- **[3 threads] Negotiation friction (both sides):**
  - Buyer: "i am a total pushover and not good at negotiating"; "should i make a list of what i want to trade and their values using tcgplayer so i can reference it?" (crindy, Dec 2025); "dont be afraid to price check, and haggle." / "Surprisingly vendors sometimes like being wrong about their ever changing prices" (eevee); "cash is king … most sellers would round down if paying that way." (MidiBitty); "if you're not completely on board with a trade and it feels like you're being in any way pressured, walk away." (MidiBitty); "i'll have more regret over a bad trade than i would over letting down a vendor" (crindy) — [Baby's first card show](https://www.elitefourum.com/t/babys-first-card-show/59914)
  - Vendor: "I loathe the "what's the lowest you'll go on this" or similar questions." (c011ect0r, Mar 2025); "people asking for "your best price" are annoying." (rainbowgym); "people always want to feel like they are getting something off no matter how good the price is." (Mr.Garrison) — [vendor thread](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
  - 2014 sports: "I dont want to feel like the guy is sizing me up to determine what the price I would go up to is." (mtcards); "not budging on price when the card is clearly overpriced by any standard" (thunderdan) — [Collectors Universe 2014](https://forums.collectors.com/discussion/922247/dealers-at-shows-whats-your-number-one-turn-off)
- **[2 threads] Unpriced or disorganised inventory wastes buyer time:** "Number one turnoff is when dealers don't put prices on cards." (bobbyw8469); "when a dealer hands me a box of cards and they are all way out of order." (jmmiller777); "I certainly do not want to waste an hour of my time going through cards" (aro13) — [CU 2014](https://forums.collectors.com/discussion/922247/dealers-at-shows-whats-your-number-one-turn-off). A vendor confirms: "Anyone who doesn't sticker their cards is losing sales because of it." (dylan, 2025) — [vendor thread](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
- **Budget and browsing:** "my budget is "what can i get for the cards i walk in with"" (crindy); "I went in with a budget, and had more fun browsing the smaller binders" (eevee) — [Baby's first card show](https://www.elitefourum.com/t/babys-first-card-show/59914)
- **Sell-then-buy strategy:** "I then use that cash to buy the cards I would want for less than their sticker" / "don't be afraid to sell your cards instead of only trading." (dragonwarrior, Dec 2025) — [same](https://www.elitefourum.com/t/babys-first-card-show/59914)
- **Non-forum guide context:** walk the hall first and ask vendors "if they're buying cards and what percentage they're giving" — [CoolStuffInc guide, Apr 2026](https://www.coolstuffinc.com/a/romanfusco-seo-04132026-four-tips-for-your-first-pokemon-card-show). Beckett advises asking for 10–20% off and notes that prices may be stale — [Beckett](https://beckett.com/news/10-tips-to-getting-the-most-out-of-your-card-show-experience).

### Inferences
- **AI fit: MEDIUM.** A "trade/deal coach" could take both sides' scanned trays, apply each side's stated % (for example 80% for my cards and 100% for theirs), and say plainly "you're giving up $X of value". It could also suggest a counter ("ask for 85%, or add card Y"). That directly serves the "pushover" persona. AI can also draft a pre-show want list with target prices from the chat assistant. It would not fix vendor attitude or disorganisation.
- **Closed-loop fit: HIGH.** Action: before the show, build a want list with max prices. Payoff: at the show, booth posts and booth inventory scans that match your wants surface "Booth 14 has 2 of your wants". The vendor gets foot traffic, so the vendor has a reason to scan stock. Return reason: post-show, unmatched wants become eBay under-market alerts and "next show" matches. Ekalight already has the show guide, booth maps, booth posts and stories, and vendor deal mode. **Missing: want-list ↔ booth-inventory matching, and a running show budget ("spent $X of $Y, bought 6 cards at avg 92% of market").** I found no competitor doing booth-level want matching. Collectr and TCGplayer have no show layer.
- Sellers' "% of market" quote tracking (which vendor offered 80% vs 85%) during a hall walk is a concrete, small feature: record a quote per booth and rank them. It fits vendor deal mode reversed for sellers.

### Gaps
- I found no forum threads where collectors explicitly ask for "which vendor has card X" or for post-show follow-up with vendors. Possible reasons are that the need is unarticulated (it may live on Reddit or Discord, which are out of scope) or that it is genuinely low. The memory note that show users are mostly attendees browsing tables suggests the former. Treat it as unvalidated.
- No Blowout Forums show threads were retrieved.

---

## 3. Selling: listing effort, fees, bulk, buylists, offloading collections

### Takeaway
On Elite Fourum (2025–2026), selling pain clusters around **low-value economics**: shipping and fees eat sub-$1 cards, and "free shipping over $5" orders lose money. A second cluster is **pricing labour**, which vendors call the most annoying part of deals. Bulk is broadly agreed to be "not worth it."

### Cited Findings
- **[2 threads] Fees and shipping kill low-end singles:** "someone wants to order 50 cards for $5 and get free shipping on top of that." / "I would have to pay $4.70+ on postage alone" (pickletrain, Jan 6 2026); "I refuse to pay $2 total for a 10 cent card." (eeveeteam); "you have to hope the orders of 1-4 cards and 100+ cards outweigh the losses on the 5-99 card orders." (eeveeteam); "I would not recommend selling bulk if your goal is to make money." (Dyl, Jan 2026); "the non Holo common bulk that is a waste of ink" (wisewailmer) — [Elite Fourum: Staying profitable on TCG Player?](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)
  - Fees are a stated reason to trade instead: "you'd have some percentage of the sold price carved out for Ebay fees" / "These little fees and things add up" (bbobrob, Dec 2023) — [Trading in the pokemon collecting community](https://www.elitefourum.com/t/trading-in-the-pokemon-collecting-community/45370)
- **[1 thread, strong] Pricing labour (vendor side):** "Card pricing takes up a majority of the time when making deals. It's the most annoying part." (wooltchi, Mar 2025); "A binder full of raw singles is much more time consuming." (youngbambino); "I also don't reprice every single card each time." (c011ect0r) — [vendor thread](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
- **Grading decisions:** "Just because you CAN grade it dosen't mean you SHOULD grade it." (Vertemes, Jan 2026); "$18.99 per card without factoring in shipping and collectors club membership" (eeveeteam) — [Staying profitable](https://www.elitefourum.com/t/staying-profitable-on-tcg-player/60030)
- **Buylist rates (non-forum, blogs):** LGS bulk buylists are said to pay "30-50% of market", and raw offers 50-60%. Listing below about $2/card "rarely pays off" given TCGplayer's ~13% combined fees — [Geeky Domain bulk guide](https://geekydomain.com/blogs/guides/how-to-sell-bulk-without-getting-lowballed); [Misprint fee comparison](https://www.misprint.com/posts/one-piece-tcg-marketplace-fees-compared). These are retailer blogs with their own interests. Official fee schedule: [TCGplayer Fees](https://help.tcgplayer.com/hc/en-us/articles/201357836).
- **MTG forum (MTG Salvation) on buylists:** a thread titled "buylist market price an excuse for dealers to rip", where one example computes the buylist at "57%" of retail — [MTG Salvation](https://www.mtgsalvation.com/forums/market-street/market-street-cafe/787935-buylist-market-price-an-excuse-for-dealers-to-rip) (snippet only; the thread's date was not checked).

### Inferences
- **AI fit: HIGH for pricing labour and the sell/hold/grade triage.** Scan a binder, and the AI sorts it into "list individually (> $2 net after fees)", "sell to vendor at ~80%", "bulk lot", and "grade candidate (grade EV > fees + $18.99 + shipping)". The output would be a net-proceeds table per channel. This answers both the "waste of ink" and "CAN vs SHOULD grade" threads. The grading advisor is already specced in the repo (docs/grading-advisor-and-trade-analyzer-spec-2026-07-16.md).
- **Closed-loop fit: MEDIUM.** Action: triage the collection. Payoff: an "offload plan" with net dollars per channel. Return reason: alerts when a "hold" card crosses its sell threshold. It could plug into buylists at the marketplace launch (memory note: buylists lead).
- Competitor coverage: TCGplayer has seller pricing tools (Pro), and Collectr has a portfolio view but no channel-net triage that I found. Unverified.

### Gaps
- I found no forum-level quotes about eBay listing effort or photo/listing time for Pokémon specifically. No Blowout thread was retrieved on buylist percentages.

---

## 4. Trading: matching haves/wants, trust, fairness

### Takeaway
Trading is hard because of **match scarcity** ("what I need is rarely found"), **asymmetric valuation** (their cards at 100%, yours at 75–90%), and **trust in online trades**. Trades also persist partly as a way to dodge fees.

### Cited Findings
- **[3 threads] Fairness and valuation:** "An unbalanced trade could mean a loss of hundreds of dollars or more." (pfm, Dec 2023); "Most trade offers I receive are a bunch of cheaper cards for one valuable/rare card." (smpratte); "usually I'm offered about 75%- 90% of last sold pricing, and their cards are valued at full market." (neverforget50in07) — [Trading in the pokemon collecting community](https://www.elitefourum.com/t/trading-in-the-pokemon-collecting-community/45370). Also "vendors at shows generally do an 80% valuation on trades" — [Baby's first card show](https://www.elitefourum.com/t/babys-first-card-show/59914)
- **[1 thread] Matching haves/wants:** "it's pretty rare to have something that someone else wants to add to their personal collection" (jonbo); "What I need is rarely found so trades are tough" (lyleberr); "Trading away a card I already own would mean leaving a gap in my collection." (stagecoach) — [same](https://www.elitefourum.com/t/trading-in-the-pokemon-collecting-community/45370)
- **[1 thread] Trust and logistics:** "Trading through the Internet requires a high level of trust between both parties." (Dyl); "I really only trade in person, so that immediately creates a limitation." (camrok37); "going to flip the card for profit the moment they have it" (lyleberr) — [same](https://www.elitefourum.com/t/trading-in-the-pokemon-collecting-community/45370)
- Elite Fourum's own trade-thread rules were contentious (2020 thread, per search snippet) — [Elite Fourum: Trading?](https://www.elitefourum.com/t/trading/27022) (not fetched).

### Inferences
- **AI fit: MEDIUM.** It can judge trade fairness from two scanned trays with explicit, symmetric % assumptions, and flag "their side is valued at full market, yours at 80%". That is cheap and high-trust if the math is transparent. AI won't solve match scarcity, which is a network problem.
- **Closed-loop fit: HIGH but network-dependent.** Public want lists and trade binders on the social profile, plus "3 people at this show want a card you own as a dupe", give a payoff at the show (in-person trading solves trust, and shows are where people trade). The return reason is notifications when a new match appears. The trade analyzer is already specced in the repo. Want ↔ have matching would need marketplace and social density. I am not aware of Collectr or TCGplayer offering trade matching (unverified).

### Gaps
- I found no forum data on trade-reference or feedback systems. Trust evidence is thin (one thread).

---

## 5. Scams and fraud: fakes, reseals, fake slabs, chargebacks

### Takeaway
Fakes, reseals and fake slabs are a long-running Elite Fourum topic: at least 8 thread titles turned up in one search, mostly 2019–2023. Forum discussion is largely about eBay and local cash deals, not shows. I found no forum-sourced chargeback threads; the chargeback material is vendor blogs only.

### Cited Findings
- **[8+ thread titles] Fakes and reseals:** "Fakes are getting out of hand" (Apr 2021): "many of them are more than convincing enough to scam even experienced buyers." / "Fakes have been around since the beginning, but it's getting worse and destroying buyer confidence." (folid); "I buy ungraded cards and I wouldn't spot this without some really close examination" (jodi); "the empty slabs are on eBay for £6 a pop" (pikachutcg) — [Elite Fourum: Fakes are getting out of hand (2021)](https://www.elitefourum.com/t/fakes-are-getting-out-of-hand/32506)
  - Other titles seen in search results (not fetched): [High-Quality Fakes](https://www.elitefourum.com/t/high-quality-fakes/27117), [The legitimacy of sealed booster boxes going forward](https://www.elitefourum.com/t/the-legitimacy-of-sealed-booster-boxes-going-forward/30222), [Are scammers making fake booster packs and filling them with legit cards](https://www.elitefourum.com/t/are-scammers-making-fake-booster-packs-and-filling-them-with-legit-cards/38547), [Real talk: Fake pokemon cards and/or PSA cases](https://elitefourum.com/t/real-talk-fake-pokemon-cards-and-or-psa-cases-a-discussion/20470), [Fake card and PSA?](https://www.elitefourum.com/t/fake-card-and-psa/16405), [Scamming Fake Cards (2019)](https://www.elitefourum.com/t/scamming-fake-cards-dark-blastoise-frostbyte-blastoise/24180), and tags [/tag/scam](https://www.elitefourum.com/tag/scam/2189) and [/tag/fake](https://www.elitefourum.com/tag/fake/2044).
  - A search snippet describes resealed fake 1st Edition boxes sold through local cash-only pickup — [legitimacy of sealed booster boxes](https://www.elitefourum.com/t/the-legitimacy-of-sealed-booster-boxes-going-forward/30222.md?page=3) (snippet only).
- **Chargebacks:** I found no forum threads. Only vendor blogs, which have a commercial interest, describe PayPal F&F and chargeback patterns — [Chargeback Gurus](https://www.chargebackgurus.com/blog/5-paypal-chargeback-scams-how-to-prevent-them).

### Inferences
- **AI fit: MEDIUM-LOW for authentication.** A visual model can flag "this scan doesn't match reference art or print features", and PSA cert lookup or slab-label consistency is feasible. But false negatives are dangerous, and a scanner that returns a confident ID on a fake creates liability. A safer framing is an "inconsistency warning" (for example, cert number or label mismatch against the scanned card), not "authentic". The repo already has slab validation work (memory: slab cert-first rebuild; PSA official API must NOT be a runtime dependency).
- **Closed-loop fit: LOW-MEDIUM.** Seller reputation inside an Ekalight marketplace or show (verified booth, transaction history) is a loop, but it is a marketplace feature rather than an AI feature.

### Gaps
- No 2024–2026 fraud threads were fetched. Show-specific fraud and chargeback stories were not found on the forums searched.

---

## 6. Vendor-side pain: pricing inventory, sourcing, display, attracting buyers

### Takeaway
One rich 2025 vendor thread names the problems: **pricing time**, **inventory sourcing**, **display/organisation**, **multi-currency**, and **haggling fatigue**. Pricing labour is the most AI-addressable of these.

### Cited Findings
- "Card pricing takes up a majority of the time when making deals. It's the most annoying part." (wooltchi); "My biggest challenge is inventory. Can't keep up. Finding new inventory it the most time consuming process for me." (c011ect0r); "figuring out how to organize/display the inventory in a semi intuitive manner" (Mr.Garrison); "Optimizing my use of table space. I can only put so many items in each case." (dylan); "we do work with different currencies. That's a challenge." (rainbowgym); "if you have to much hurry you miss the best cards." (rainbowgym) — all Mar 2025, [Elite Fourum vendor thread](https://www.elitefourum.com/t/any-card-show-vendors-here-would-love-to-pick-your-brain/54638)
- Collectors read unpriced cards as a negative ("Number one turnoff is when dealers don't put prices on cards." — [CU 2014](https://forums.collectors.com/discussion/922247/dealers-at-shows-whats-your-number-one-turn-off)), and a vendor estimates that unstickered cards lose sales (2025 thread above).
- Market context (trade press, not a forum): dealers' main 2024 complaint was the price of new unopened product — [Sports Collectors Daily, Dec 2024](https://www.sportscollectorsdaily.com/sports-card-dealers-on-the-triumphs-and-challenges-of-2024/).
- Competing vendor scan tools exist (marketing claims, not forum evidence): DeckTradr POS mode with a "Check Recent Sales" drift alert, VendBro (TCGplayer price per scan, eBay sold on demand, CSV export of a show session), and CardSeeker (buy-price calculator, paid for vendors) — [DeckTradr](https://apps.apple.com/us/app/decktradr/id6748241256), [VendBro FAQ](https://scanotron-landing.pages.dev/faq), [CardSeeker](https://cardseeker.vercel.app/).

### Inferences
- **AI fit: HIGH for pricing and sticker generation.** Scan a tray, auto-price at a chosen % of market, print or label, and run a "reprice stale stickers" pass that flags cards whose sticker is now more than 15% off market (vendors admit "I don't reprice every single card"). Multi-currency is solvable deterministically, but note the user rule: **USD only, never show yen**.
- **Closed-loop fit: HIGH.** Vendor action: scan booth inventory into the show guide. Payoff: attendees' want lists match it, producing booth visits and sales recorded via vendor deal mode. Return reason: post-show stats ("43 attendees viewed your booth; 6 wants matched") and a reason to scan again at the next show. Ekalight's vendor deal mode plus booth posts already cover half of this. The **inventory→want-match→foot traffic** link is the missing piece and the differentiator over DeckTradr/VendBro, which are single-sided POS tools.

### Gaps
- Only one vendor-side forum thread was found. Vendor views on scanner apps (accuracy, speed at shows) were not found on the forums.

---

## 7. What forum users say about existing tools

### Takeaway
Forum mentions of tools are sparse and mostly negative on accuracy or coverage. TCGplayer is distrusted but used as a time-saving anchor; Card Ladder is called "way off" for some sets; Collectr is missing items and (in 2023) had no manual entry; Pokellector prices are "not representative"; spreadsheets are the fallback.

### Cited Findings
- TCGplayer: see section 1 ([manipulation thread](https://www.elitefourum.com/t/tcgplayer-price-manipulation/37944)). Also "I cannot remember the last time I referenced TCGplayer for any price at all." (joetehman, 2022) — [same](https://www.elitefourum.com/t/tcgplayer-price-manipulation/37944)
- Card Ladder: "way off for some sets and is entirely broken for packs." (packyman, Mar 2026) — [Elite Fourum](https://www.elitefourum.com/t/should-i-go-off-tcgplayers-market-price/61087)
- Collectr: "I found it's missing some things and there's no manual entry option" (Versy, Sep 2023). The general complaint about apps: "they all end up missing something in the end" (mrbubbles quoting another thread) — [Keeping track of your collection](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940). (Collectr has since documented an error-reporting flow — [Collectr help](https://getcollectr.notion.site/How-to-Report-an-Error-27449a5002c043ceb7dc75e16b0c0c1e).)
- Pokellector: "the prices shown there arent really representative" (DjessyNL, 2023) — [same](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
- Spreadsheets as the fallback: "So I thought of just keeping an eye on my collection in Excel" / "I know a lot of people use spreadsheets" — [same](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
- Paywall worry: "it will be going paid eventually" (about TCGcollector, 2023) — [same](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)

### Inferences
- Coverage completeness (every card, every variant, manual entry) and price explainability are the two openings forums point to. Neither is an AI problem first. Explainability is where an AI layer adds value; coverage is a catalog problem (memory: Scrydex EN+JP only; SEA promos missing).
- I found no forum evidence about PSA app, PriceCharting or Rare Candy specifically.

### Gaps
- No forum quotes about PriceCharting, the PSA app, Rare Candy, or the TCGplayer *app* (as opposed to its market price). TCGplayer Infinite article comments could not be retrieved; they are likely JS-rendered and none surfaced in search.

---

## Cross-cutting summary (ranked by forum recurrence × Ekalight fit)

| # | Pain point | Threads found | AI fit | Loop fit | Already in Ekalight? | Concrete idea |
|---|---|---|---|---|---|---|
| 1 | Fair value now, conflicting comps, condition | 6 | High | Med-High | Partly (multi-source price) | Confidence-scored price with "why" explanation + thin-market flag; "scanned at show, didn't buy" auto-watch |
| 2 | 80%-of-market offers / lopsided valuations | 3–4 | Med | High | Vendor deal mode (% quote) | Seller-side quote log per booth ranking vendors; symmetric trade-fairness check |
| 3 | Negotiation anxiety | 3 | Med | Med | No | Deal coach: counter-offer suggestion based on market % and cash |
| 4 | Low-value selling economics / bulk / grade-or-not | 2–3 | High | Med | Grading advisor specced | Net-proceeds triage per card across channels (list / vendor / bulk / grade) |
| 5 | Vendor pricing labour, stale stickers | 2 | High | High | Vendor deal mode | Tray auto-price + stale-sticker reprice alerts; booth inventory → attendee want matching |
| 6 | Trade matching + trust | 1–2 | Low-Med | High (network) | Trade analyzer specced; social | Show-scoped haves/wants match ("3 attendees want your dupe") |
| 7 | Fakes / reseals / fake slabs | 8+ titles (mostly 2019–2023) | Med-Low | Low-Med | Slab validation work | Inconsistency warning (not "authentic"); verified-booth reputation |
| 8 | Tool accuracy and coverage gaps | 3 | Med (explainability) | — | — | Manual entry + "report price" loop that visibly fixes the data |

Overall evidence caveat: the forum signal here is concentrated in Elite Fourum (Pokémon), with one older Collectors Universe sports thread. The counts are small. Treat ranking as directional, not statistical.
