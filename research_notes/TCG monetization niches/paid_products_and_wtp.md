# What TCG collectors and vendors already pay for (late 2026): paid products and willingness-to-pay evidence

Researched 2026-11-29. Store prices come from the US App Store "In-App Purchases" lists, fetched 2026-11-29, unless another source is given. Ratings come from the iTunes Lookup/Search API on the same day. Review quotes come from the US App Store review RSS (`https://itunes.apple.com/us/rss/customerreviews/page=N/id=<id>/sortBy=mostRecent/json`, pages 1–3) and are dated by review date. Reviewer names are left out.

Prior research (docs/competitor-research-centering-grading-collecting-2026-09-09.md) already holds the complaint profiles and Sept-2026 prices for Pokellector, TCG Collector, PokeData, Card Ladder, PriceCharting, pokemonprice, Collectr, TCGplayer, Ludex and CollX, plus the AI-grader and centering-tool price table. This file re-checks those prices and adds what is new.

## 1. Collector apps/tools with paid tiers: prices, what's paywalled, 2025–26 pricing changes

### Takeaway
Most consumer collector apps cost $4.99–$9.99/mo or $40–$100/yr. Data-heavy "investor" tools cost $15–$50/mo (Card Ladder $19.99, Market Movers $9.99/$24.99/$49.99, 130 Point $9.99–$24.99, Alt sold-history $15). Every price in the earlier Sept-2026 table is unchanged as of 2026-11-29. The 2026 price story is not price hikes. It is free-to-paid flips: Ludex now charges just to view your own collection (Aug 2026). PokeData moved features behind its paywall (June 2026). PSA raised grading fees and its club price. A new wave of Pokémon-first apps, such as Shiny, DeckTradr and HoloDex, now competes on "free unlimited scans" with an optional Pro tier.

### Cited Findings
**Pricing tools and portfolio apps (US App Store IAPs, 2026-11-29 unless noted)**
- **Collectr** (id1603892248; 4.88★, 71,201 ratings, up from 64,347 on 2026-09-09): PRO costs **$7.99/mo or $59.99/yr**, the same as in September. A third-party paywall tracker updated 2026-10-25 shows the same prices ([Adapty paywall library](https://adapty.io/paywall-library/collectr/)). A review from 2026-11-11 says "you get 30 scan for free". One from 2026-09-27 says "Showed annual subscription price of $59.99, after subscribing I was charged $84.78" (probably tax or a different plan; unverified). — [App Store](https://apps.apple.com/us/app/id1603892248)
- **PokeData** (id6504906730; 4.84★, 2,080 ratings): Gold costs **$7.99/mo or $79.99/yr**. Platinum costs **$19.99/mo or $199.99/yr** with 10k API credits, or **$59.99/mo or $599.99/yr** with 30k credits. These prices are unchanged since September. — [App Store](https://apps.apple.com/us/app/id6504906730)
- **Card Ladder** (id1541535971; 4.86★, 12,612 ratings): PRO costs **$19.99/mo or $199.99/yr**, unchanged. — [App Store](https://apps.apple.com/us/app/id1541535971). PSA Collectors Club is reported at **$149/yr Standard or $199/yr Premium, and Premium bundles Card Ladder Pro** (secondary source, via search summary) — [allvintagecards](https://allvintagecards.com/psa-grading-costs/). An Elite Fourum thread title records the club going from **$99 to $149** — [elitefourum](https://www.elitefourum.com/t/psa-increases-collectors-club-annual-membership-price-from-99-to-149/47259) (I did not confirm the date).
- **PriceCharting** (id6452190948; 4.82★, 28,194 ratings): Collector tier costs **$5.99/mo or $59.99/yr** in the app. The web price is $6/mo, and the web Legendary tier is $49/mo (both per the prior research). — [App Store](https://apps.apple.com/us/app/id6452190948)
- **Market Movers** (Sports Card Investor LLC; id1561027917; 4.62★, 1,696 ratings). Prices on the website and App Store match:
  - **Starter $9.99/mo or $99.99/yr**: comps search, scanning, 25-item collection, 5 alerts.
  - **Premium $24.99/mo or $249.99/yr**: 250 cards or sealed boxes, daily updates, 20 alerts, "Market Pulse" indexes, "multiple sports and TCG".
  - **Unlimited $49.99/mo or $499.99/yr**: unlimited items and alerts, "Intelligence Reports", **monthly video calls with Geoff & T-Pott**, partner discounts.
  - The site claims "Join 75,000+ Happy Hobbyists".
  - [marketmoversapp.com](https://www.marketmoversapp.com/); [App Store](https://apps.apple.com/us/app/id1561027917). The Sports Card Investor companion app has 4.84★ from 37,847 ratings.
  - Corporate news: CardsHQ and Sports Card Investor combined under the CardsHQ brand in June 2026 (search summary; primary not fetched) — [buzzsprout podcast listing](https://www.buzzsprout.com/2506579/episodes/18430051-why-billionaires-are-buying-cards-and-what-it-means-for-you).
- **130 Point** (130 Point Pty Ltd, id6504721152; 3.17★ from only 6 ratings, so the app has little traction; the free website is the real product). Plans: **Basic $9.99/mo or $99.99/yr**, **Premium $14.99/mo or $149.99/yr**, **Platinum $24.99/mo or $249.99/yr**. — [App Store](https://apps.apple.com/us/app/id6504721152)
- **Alt** (id1575997830; 4.89★, 15,795 ratings; the iOS app has no IAPs). Alt says it has "no account creation, or ongoing subscription fees". An optional **sold-history subscription costs $15/mo** (help article; may be dated). Other fees:
  - a $5 fee for raw cards sent to the Vault;
  - a new low-value-card vaulting fee for cards vaulted after March 2026 (sources disagree on Mar 11 vs Mar 18).
  - [Alt fees](https://support.alt.xyz/en/articles/9682168-alt-fees); [sold-history subscription](https://support.alt.xyz/en/articles/9609974-subscription-for-full-sold-history-access)
- **Beckett OPG** (shown in the App Store "you might also like" block on several card-app pages):
  - Single Sport $14.99/mo, $40.99/3 mo, $129.99/yr
  - Total Access $40.99/mo or $349.99/yr
  - "Organize" $6.99/mo or $64.99/yr; "Player" $4.99/mo
  - (scraped from the embedded description; moderate confidence) — [App Store page context](https://apps.apple.com/us/app/id1533690124)

**Scanner and collection apps**
- **Ludex** (id1616691213; 4.71★, 28,440 ratings) has four tiers:
  - **Standard $3.99/mo or $39.99/yr**
  - **Lite $4.99/mo or $44.99/yr**
  - **Ludex $9.99/mo or $89.99/yr**
  - **Pro $24.99/mo or $239.99/yr**
  - **Change in Aug 2026:** "No longer a free app. I've scanned over two thousand of my cards over the last four years all for free… now I can't view anything in my collection without paying. Bye bye, Ludex." (2026-08-11, 1★). Also: "Having to subscribe to see your own collection is ridiculous." (2026-08-09, 2★).
  - Some reviews still praise the free tier ("Ludex can do it for free", 2026-08-17), so the gating may be partial. — [App Store](https://apps.apple.com/us/app/id1616691213)
- **CollX** (id1581164444; 4.59★, 51,533 ratings): **Pro $9.99/mo or $99.99/yr**, and a new **Gold tier at $24.99/mo or $249/yr** ("paying for subscription services including their new gold tier", 2026-10-30). Pro includes **monthly marketplace credits**: "with the Pro subscription you get monthly credits to buy cards- feels like my subscription pays for itself" (2026-10-18, 5★). — [App Store](https://apps.apple.com/us/app/id1581164444)
- **Shiny** (id6593663349; 4.88★, 3,831 ratings): Pro costs **$4.99/mo**, **$7.99** (a second monthly SKU), or **$59.99/yr**. **Lifetime Collector Pro Pass costs $99.99–$119.99**, and a $34.99 gift pass is offered.
  - The description says scanning is **unlimited**, the portfolio is "completely for free", and price history is free.
  - A review describes a **bundle**: "Buy the subscription pack for all three which includes Double Holo premium access… and access to their invite only discord group that tells you when drop are going live" (2026-08-15).
  - [App Store](https://apps.apple.com/us/app/id6593663349)
- **DeckTradr** (id6748241256; 4.88★, 1,383 ratings; updated 2026-11-27): **Premium $6.99**, **Pro $24.99/mo or $199.99/yr**. Pro "turns your phone into a full TCG point-of-sale system". Exports and import are paywalled. — [App Store](https://apps.apple.com/us/app/id6748241256)
- **HoloDex** (id6747442689; launched 2025-09-08; **4.83★, 26,080 ratings in ~14 months**). It sells many SKUs:
  - weekly $4.99
  - monthly $7.99 or $12.99
  - yearly $49.99
  - "Deal" $34.99
  - various offers at $24.99–$39.99
  - Its AI grading feature is behind the paywall. — [App Store](https://apps.apple.com/us/app/id6747442689)
- **Dex** (Pokémon; id1555489854; 4.82★, 14,863 ratings): **Dex+ $3.99–$4.99/mo, $34.99–$44.99/yr, Lifetime $109**. — [App Store](https://apps.apple.com/us/app/id1555489854)
- **Collectibles.com / Cardbase** (id1533404340; 4.62★, 9,948 ratings) sells many SKUs:
  - Unlimited plan $2.99–$8.99/mo or $24.99–$49.99/yr
  - Lifetime $99.99
  - "Cardbase premium" $24.99/mo
  - [App Store](https://apps.apple.com/us/app/id1533404340)
- **Komp TCG** (comps app with shill-bid detection; launched 2026-02-20; 4.99★, 343 ratings): **Unlimited $9.99/mo or $59.99/yr**. — [App Store](https://apps.apple.com/us/app/id6757382005)
- **Dragon Shield scanners** (Arcane Tinmen; MTG app id1460657155, 4.63★, 3,753 ratings; separate Poké/YGO/FaB apps exist). Tiers: Common $1.99/mo, Uncommon/Premium $3.99/mo, yearly $29.99–$39.99. — [App Store](https://apps.apple.com/us/app/id1460657155)
- **CardCastle MTG**: the iOS app was last updated 2023-11-01 (4.53★, 378 ratings). It is effectively dormant, and I found no current price.
- **Pokellector** (id600580227): last updated **2024-10-17**. It is stale, with 4.67★ from 3,849 ratings.
- **TCGplayer Subscription: $8.99/mo** (from the prior research).

**Grading (the biggest recurring spend; price changes in 2026)**
- PSA raised fees for new submissions on **2026-02-10**:

  | Tier | Old | New |
  |---|---|---|
  | Value Bulk | $21.99 | $24.99 |
  | Value | $27.99 | $32.99 |
  | Value Plus | $44.99 | $49.99 |
  | Value Max | $59.99 | $64.99 |
  | Regular | $74.99 | $79.99 |

  Source: [Collectors Universe forum, 2026-02-10](https://forums.collectors.com/discussion/1120795/another-price-increase-with-less-service); [PSA submission updates (Feb 2026)](https://www.psacard.com/info/submission-updates)
- The Value tiers were then paused around May–June 2026 after a reported ~10M-card backlog. A new **Standard tier opened 2026-09-14 at $59.99** (90–100 business days, $1,000 insured value). **Premier** (formerly Walk-Through) costs **$599/card**. Sources conflict on Value's status: one says it reopened at $39.99. — [Sports Collectors Daily](https://www.sportscollectorsdaily.com/psa-to-launch-new-59-99-standard-grading-option-sets-european-launch/); [icv2](https://icv2.com/print/article/63751); [cardgrade.io (secondary)](https://cardgrade.io/blog/psa-value-tiers-paused-2026)
- GameStop's PSA service costs **$39.99/card + $9.99 shipping per submission** (Nov 2026, secondary) — [thepricer](https://www.thepricer.org/how-much-does-gamestop-psa-grading-cost/)

### Inferences
- The accepted consumer price band is unchanged: $4.99–$9.99/mo, or about $40–$100/yr. Lifetime options cluster at $99–$120 (Shiny, Dex, Cardbase), and one DeckTradr user volunteers "I'd spend $120 up front". Pricing above $20/mo exists only where the product is sold as profit tooling or a data terminal (Card Ladder, Market Movers Premium/Unlimited, 130 Point Platinum, DeckTradr Pro for vendors, PokeData Platinum API).
- Market Movers prices access to people, not only data: the $49.99 tier includes monthly calls with the hosts. Community access is a real price lever.
- CollX's "credits that pay for the sub" and Shiny's bundle with Double Holo plus a drops Discord show that bundling a subscription with marketplace credits or restock alerts makes it feel free.
- PSA grading is still the largest recurring hobby spend: at $25–$80/card, one 20-card submission costs more than a year of any app. That makes any tool that answers "should I grade this?" easy to justify.

### Gaps
- I did not find the current Sports Card Investor app IAPs, Double Holo's premium price, CardCastle's current pricing, or a primary source for the Collectors Club Premium/Card Ladder bundle.
- I found no 2025–26 public price-change announcement for Collectr, Card Ladder, or Market Movers. The "price-change" events are paywall moves (Ludex, PokeData).
- Google Play prices were not re-checked.

## 2. Paid communities: restock/cook groups, Discords, Patreons, newsletters

### Takeaway
Pokémon restock alerts are the largest paid-community category. They cost **$6–$25/mo**, and in 2026 they have turned into apps (PokeNotify, CCN). Reviews split sharply. Buyers who got product at MSRP say "worth every penny". Small-town and rural users, and anyone who missed drops, call it paying to do the work. Paid investing communities for Pokémon are small: hundreds of members on Skool, with no public prices found.

### Cited Findings
- **PokeNotify** (app id6772830132; launched 2026-08-10; **4.81★, 1,318 ratings in ~3.5 months**): **Trainer Pass $9.99** (monthly per Buttondown review title "$7.99 a month" — conflicting; App Store IAP shows $9.99). The free tier has community reports. The paid tier adds online restock alerts and a premium Discord.
  - Its page claims "over 25,000 active members" (third-party review).
  - Quotes:
    - "I started with the free trial and I quickly realized this was worth every penny… I went from not ever being able to buy Pokémon cards for my kids, to choosing which ones I want!" (2026-11-18, 5★)
    - "Customer Service literally told me to call the store to see if the quantities are there when I'm paying for the service" (2026-11-20, 1★)
    - "Anything useful like online restock notifications are behind a paywall" (2026-10-28, 1★)
  - [App Store](https://apps.apple.com/us/app/id6772830132); [Buttondown review](https://buttondown.com/daniel_lindqvist85/archive/pokenotify-pricing-on-whop-7-99-a-month-for-the-app/)
- **CCN: TCG & Collectible Alerts** (id1609983545; 4.32★, 2,175 ratings). Plans:
  - Collector Membership $14.99–$19.99/mo or $59.99–$69.99/yr
  - Annual $39.99–$54.99
  - "Lifetime and Collector+" $129.99
  - **Hard paywall at launch** ("Subscription Required").
  - Negative quotes:
    - "By the time you get notifications… everything is already sold out" (2026-11-25)
    - "pay subscription > get spammed with botting advertisements > pay for botting mentorship…" (2026-11-17)
    - "for smaller towns there is just no one else on there… I'm paying to do the work" (2026-11-09)
    - "pay almost $40 from the get go without even testing the app" (2026-11-09)
  - Positive quote: "I've paid for two different tiers so far" (2026-11-17, 5★).
  - [App Store](https://apps.apple.com/us/app/id1609983545)
- Whop-listed Pokémon restock groups (prices from third-party review pages; may be stale):

  | Group | Price | Members / reviews |
  |---|---|---|
  | **Poke Signals** | $9.99/mo | ~3,200 members; 4.91★ from 454 reviews |
  | **Lunch Money** | $25 per 30 days | multi-category; "1,001 members say" |
  | **PokeFinder** | $6.99/mo | 100+ retailers in US/UK/CA/AU |
  | **Poke Plus** | $10.99/mo (from $13.74) | 32 members (Whop listing) |
  | **Poke Alerts** | $5.99/mo | "23,000+" claimed |
  | **Rippin Packz** | $6.99/mo | Discord |

  Sources: [Poke Signals review](https://buttondown.com/daniel_lindqvist85/archive/poke-signals-whop-review-is-9-99-a-month-really-enough/); [Lunch Money pricing](https://buttondown.com/lily_wheeler69/archive/lunch-money-pricing-on-whop-25-a-month-everything-included/); [Poke Plus on Whop](https://whop.com/poke-plus/products/poke-plus/); [Rippin Packz Discord](https://discord.com/servers/rippin-packz-1367457689386356766)
- Caveat on these sources: many of the "reviews" are templated Buttondown or Google Sites pages (e.g., sites.google.com/view/glowlane452/…) and look like affiliate SEO. Treat their member counts as marketing claims.
- **Investing communities:**
  - **Pokemon Investor's Club** (Skool): 894 members, free entry. "Annual members" get a Poke Portfolio Tracker and a grading tutorial. No price is shown. — [Skool](https://www.skool.com/pokemon-investor-club-7687/about)
  - **Cardboard Empire** (Skool): teaches reselling, with pay-what-fits support (Dec 2025). — [Skool](https://www.skool.com/pokemon-investor-club-7687/cardboard-empire-20-i-need-your-help)
  - Newsletters (TCG Pocket Money, TCG Buyers Club on beehiiv) are free as far as I could see.
- Sports comparison: Market Movers Unlimited ($49.99/mo) sells host access and video calls (§1).

### Inferences
- In Pokémon, people pay recurring money for access to product, not for analysis. Restock alerts reach thousands of paying members at $6–$25/mo. Pokémon investing analysis has no visible paid community at scale.
- Restock value is local and depends on network density, so it fails outside big metros. This is a structural complaint, not a quality complaint.
- Hard paywalls before any value is shown (CCN) generate most of the 1★ reviews. PokeNotify's free tier with a 7-day trial has a higher rating (4.81 vs 4.32).

### Gaps
- Discord member counts for the large Pokémon cook groups are not public or verifiable.
- I found no Patreon or YouTube-membership price points specific to Pokémon market analysis.
- Whop pages were not fetched directly.

## 3. Vendor and shop tools: POS and inventory for show vendors and LCS

### Takeaway
2026 brought a burst of new **iPhone apps for card-show vendors**. At least eight launched between Apr and Aug 2026, priced **$5–$25/mo**. Most have few ratings (2–27), except DeckTradr (1,383). Brick-and-mortar shop software sits much higher: BinderPOS $100–150/mo plus commission (waitlisted), SortSwift $49.99/mo, Storepass from $499/mo. TCGplayer Pro has no monthly fee, a 2.5% fee, and a per-order cap raised to $75 in Feb 2026.

### Cited Findings
**Show-vendor apps (App Store, 2026-11-29)**

| App | Price | Ratings / launch | What paid unlocks |
|---|---|---|---|
| **DeckTradr Pro** | $24.99/mo or $199.99/yr | 4.88★, 1,383 | full POS |
| **Vendilot** (LightningByte, id6761602227) | Collector+ $5.99/mo or $49.99/yr; Pro vendor plan | 3 ratings; updated 2026-11-28 | Free vendor tier: 50 cards and 10 SmartScans/day. Pro: unlimited, labels, a "collector code" so customers at your table scan their own cards and their lists show on your phone live. Teams: shared inventory. Collector+: SmartScan, unlimited alerts, 1-yr history, AI assistant, CSV export. |
| **GlassCase** | $14.99/mo or $119.99/yr | 4 ratings | Free up to 200 cards; Pro: unlimited inventory, CSV import/export (incl. Squarespace), NIIMBot label printing |
| **CardShow Pro** | Dealer $9.99/mo or $79.99/yr; Collector $4.99/mo or $39.99/yr | 2 ratings | Free = 10 cards; Dealer: Show Mode, Table Mode, Expenses, Profit Index, Tax Export |
| **VendBook** | Pro $2.99/wk, $7.99/mo, $59.99/yr; "Founding Vendor" $199.99 | launched 2026-08-31 | 3-day trial ("enough for a full show weekend") |
| **VendorDex** | Master $9.99/mo (the $4.99 IAP is listed as "Master") | 8 ratings | Free = unlimited inventory and event applications; paid: show-day POS, featured listings, graded pricing |
| **Vendy** | Plus $4.99, Pro $7.99 | 27 ratings | Pro: unlimited comps, larger inventory, **Card Ladder pricing integration**; RSVP shows which vendors are setting up |
| **CardForge** | no IAP | 3.0★, 14 ratings | — |

Store pages: [DeckTradr](https://apps.apple.com/us/app/id6748241256), [Vendilot](https://apps.apple.com/us/app/id6761602227), [GlassCase](https://apps.apple.com/us/app/id6778606197), [CardShow Pro](https://apps.apple.com/us/app/id6774425130), [VendBook](https://apps.apple.com/us/app/id6802364370), [VendorDex](https://apps.apple.com/us/app/id6780018127), [Vendy](https://apps.apple.com/us/app/id6760636027), [CardForge](https://apps.apple.com/us/app/id6761015666)

Other vendor-oriented apps appear in the store's "You Might Also Like" (not priced): Fliperr (AI bookkeeping for collectors), FadeKick Business.

DeckTradr Pro is worth it, per its users:
- "The POS this app offers is absolutely game changing for anyone who sells cards in person… Pro sub completely worth it and there is no other app on the market doing what this one does" (2026-01-20, 5★)
- "cut down the time it takes for me to comp a stack of cards by over 75%! And the pro version with the vendor POS allows me to easily track all of my sales, purchases, expenses" (2025-07-11 [sic; RSS date 2026-07-11], 5★)
- "the finance part… it is more expensive but when you can finally see your expenses/profits all tracked" (2026-08-13)

Against it:
- "Doesn't seem remotely worth the price. Other apps offer card scanning with lot review and deal tracking for free" (2026-05-12, 1★)

DeckTradr is winning switchers from Collectr:
- "far better than collectr. They got too stingy and bloated the app" (2026-11-23)
- "definitely worth the swap from Collectr" (2026-11-19)

**Shop software**
- **BinderPOS** (TCGplayer): **Basic $100/mo, Pro $150/mo**, plus **2.5% of sales** through the TCGplayer integration (offset by a 1% marketplace-fee discount) and a 2% website commission. It is reported **waitlist-only for new signups** (competitor source, Jan 2026). — [TCGplayer fee article](https://seller.tcgplayer.com/articles/unlocking-the-power-of-binderpos-understanding-the-fee-structure/); [TCGSync comparison](https://tcgsync.com/binderpos-alternative.html)
- **TCGplayer Pro**: no monthly fee, a **2.5% Pro Fee** on shipped online sales, capped at **$75/order (raised from $50 in Feb 2026)**. — [TCGplayer help](https://help.tcgplayer.com/hc/en-us/articles/115003242688-TCGplayer-Pro-Pricing); [SortSwift compare (competitor)](https://sortswift.com/compare/tcgplayer-pro)
- **SortSwift POS**: **$49.99/mo** with unlimited registers; the scanner is free. — [SortSwift](https://sortswift.com/pos)
- **Storepass**: Starter **$499/mo**. — [storepass.co](https://storepass.co/)
- **Kori TCG Manager** (Shopify app): free plan; Pro adds nightly auto-pricing. — [Shopify App Store](https://apps.shopify.com/kori-tcg-manager)
- **Crystal Commerce**: pricing not published.

### Inferences
- The vendor tool niche is crowded and very young. Most entrants launched Apr–Aug 2026 with fewer than 30 ratings, and only DeckTradr has traction. Prices converge on $10–$25/mo for "Pro/Dealer". Common features are POS, inventory, label printing, P&L/tax export, and show mode.
- Vendors call a subscription worth it when it saves comping time and tracks P&L. A pure scanner is not enough.
- Vendilot's customer-scans-at-my-table feature and Vendy's "which vendors are setting up" RSVP show a move toward connecting show attendees with vendors.

### Gaps
- I found no pricing or listings for **CollectorBased, Nanab, CardOps or Double Holo vendor tools**. Searches returned nothing, and I did not fetch these sites directly.
- DeckTradr's "Plus" tier contents are unclear.
- No vendor-app complaint mining beyond the reviews above (most of these apps have few or no written reviews).

## 4. Services: grading prep and submission, consignment, insurance, price alerts

### Takeaway
The service layer charges percentages and per-card fees, not subscriptions:
- consignment at **6–16%** (PSA Vault/eBay 7–16%; eBay's own fee 13.25%)
- auction houses: 0–12% seller fee plus a **15% buyer's premium**
- grading at **$25–$80/card** for most tiers
- insurance at about **$5–$10 per $1,000 of value per year**
- price alerts are sold as features inside subscriptions (PokeData Gold 20 alerts; Market Movers 5/20/unlimited), not as standalone products.

### Cited Findings
- **PSA Vault → eBay consignment**: **16% under $100, ~13% under $1,000, 7% over $5,000**, with no separate eBay fees (2026 guide plus older SCD reporting; I could not open eBay's own rate page). — [Sports Collectors Daily](https://www.sportscollectorsdaily.com/psa-ebay-fixed-price-listings/); [pregradecards (secondary)](https://pregradecards.com/blog/psa-vault-explained-2026)
- **eBay standard trading-card FVF**: 13.25% up to $7,500, then 2.35% above (2025 article; a temporary cut applied for cards over $1,000). — [Sports Collectors Daily](https://www.sportscollectorsdaily.com/ebay-temporarily-cutting-final-value-fees-higher-value-trading-cards/)
- **Goldin**: seller commission 0–10%, negotiable to zero on large consignments, plus a **15% buyer's premium** (third-party calculator, undated). Goldin is now eBay-owned. — [grand-screen calculator](https://grand-screen.com/tools/auction-house-fee-calculator/); [Sports Collectors Daily](https://www.sportscollectorsdaily.com/collectors-ebay-goldin-deal-now-done)
- **Fanatics Collect**: sources conflict. One says 6% on Buy Now, another says a 0–12% seller fee plus a 15% buyer's premium, and Vault sales are quoted at 6–13.33%. — [pregradecards](https://pregradecards.com/blog/best-marketplaces-sell-graded-cards-2026); [grand-screen](https://grand-screen.com/tools/auction-house-fee-calculator/)
- **Alt**: no subscription required; vault fees as in §1.
- **Insurance (Collectibles Insurance Services)**:
  - about **$175/yr for $25k** of coverage and **$550/yr for $100k** (quoted from a CIS assistant VP, older SCD article)
  - $0 deductible on collector policies, $200 on dealer policies
  - a 2026 guide puts it at $0.50–$1.00 per $100/yr, or **$250–$500/yr for a $50k collection**
  - Cornell & Finkelmeier: about **$900/yr for $100k** with a $1,000 deductible
  - Sources: [SCD](https://sportscollectorsdigest.com/news/are-your-sports-collectibles-insured); [The Card Shop Finder, Apr 2026](https://thecardshopfinder.com/blog/how-to-insure-valuable-card-collection/); [Cardboard Connection](https://www.cardboardconnection.com/how-to-insure-your-sports-card-and-memorabilia-collection); [CIS Pokémon page](https://collectinsure.com/pokemon-insurance/). Beckett also co-brands insurance — [beckett.com/insurance](https://beckett.com/insurance).
- **Grading**: see the PSA table in §1. The extra cost per bulk submission is about $2.50/card for shipping and supplies (secondary). — [cardshopfinder PSA cost 2026](https://thecardshopfinder.com/guides/psa-grading/psa-grading-cost-2026/)
- **AI pre-grading credits** ($0.83–$2/grade; subscriptions $4.99–$24.99/mo) are covered in the prior research doc. New evidence on trust: "Holodex gave my card a 9.6. I trusted that an decided to invest in a grading… I had to spend $150 for the grading. It came back a 6." (HoloDex review, 2026-10-09).

### Inferences
- Value moves through percentage fees: about 13% on eBay and 15% buyer's premiums at auction houses. A $500 card sale costs the seller about $65, which is more than a year of most app subscriptions. Tools that route sales or vault holdings can earn take-rate revenue, not only subscription revenue.
- Insurance is cheap per collector (low hundreds per year) and needs an itemized inventory with values, which a collection app already produces.

### Gaps
- I did not find prices for **grading prep/submission middlemen** (e.g., per-card prep or "submission service" fees from LCSs and PSA dealers). Search returned only PSA's own tiers.
- I found no standalone paid price-alert services for singles.
- I did not get current primary fee pages for Fanatics Collect or Goldin.

## 5. Where users say a subscription IS worth it vs NOT worth it

### Takeaway
"Worth it" shows up when the subscription (a) gets you product you otherwise can't get (restock alerts), (b) saves time or tracks money for sellers (DeckTradr POS, CollX credits), (c) gives unlimited scans to people with big collections (Shiny), or (d) provides data people trust (PriceCharting eBay sales). "Not worth it" shows up when the paid feature doesn't work, especially the scanner or login and subscription recognition. It also shows up when free alternatives exist (eBay sold filter, TCGplayer, Ludex/Shiny free), when the paywall covers your own data or an advertised feature, or when the price is per-person for families.

### Cited Findings
**Worth it (App Store reviews, 2026)**
- Shiny:
  - "If you have a big collection the monthly subscription seems worth it. It stays updated fairly accurately." (2026-09-20)
  - "Worth the money for the i finite scans if you have lots of cards." (2026-10-02)
  - "the subscription isn't that pricey the scanning is fast and accurate… it does not grab alternate languages to comp your card" (2026-09-29)
  - "you can get premium for a good price and it's so worth it. The app has accurate prices even for every condition type and if it's graded or not" (2026-10-24)
  - [RSS](https://itunes.apple.com/us/rss/customerreviews/id=6593663349/sortBy=mostRecent/json)
- PriceCharting:
  - "The monthly subscription is worth every penny if your an active collector" (2026-08-29)
  - "I've got subscriptions to several apps and this by far has the most accurate, thorough and up-to-the-second sales data from eBay for raw Sportscards" (2026-11-12)
  - [RSS](https://itunes.apple.com/us/rss/customerreviews/id=6452190948/sortBy=mostRecent/json)
- CollX:
  - "with the Pro subscription you get monthly credits to buy cards- feels like my subscription pays for itself" (2026-10-18)
  - "I've got paid annual subscriptions to a couple of other apps… CollX Pro is definitely in the daily rotation now" (2026-11-08)
- Market Movers: "Easy to use and love the scanning aspect! Worth the money!" (2026-11-17)
- Card Ladder (wants to pay more for family seats): "At the current price, $820 a year to have Pro for us all! Maybe… +$5 a month for each additional family member?… I would absolutely swing an extra $120 a year for them each" (2026-11-15, 5★). This is a concrete family-plan WTP signal (about $10/mo per added minor).
- DeckTradr: "game changing… Pro sub completely worth it" (2026-01-20); "I'd spend $120 up front" for lifetime (2026-11-23).
- PokeNotify: "worth every penny" (2026-11-18); "If you are debating on which app is worth the money th[is is it]" (2026-11-13); "Pokenotify has secured me a bunch of product that past couple years, solid service and worth the price!" (2026-10-30).
- Collectr: "PERFECT APP DEFINITELY WORTH IT" (2026-09-29); "works fine without subscription" (2026-11-25), meaning the free tier is enough for many.

**Not worth it**
- Card Ladder ([RSS](https://itunes.apple.com/us/rss/customerreviews/id=1541535971/sortBy=mostRecent/json)):
  - "I'm paying $19.99 a month to be able to scan not type everything in, however most scans… have to be typed in" (2026-09-11)
  - "Alt does it for free there's no reason we pay $20 a month and card ladder can't do that" (2026-10-12, on removing non-paying buyers' comps)
  - "Not worth paying for." (2026-09-08)
  - "Paid $200 for the year and it will not allow me to start my collection" (2026-10-30)
- Market Movers ([RSS](https://itunes.apple.com/us/rss/customerreviews/id=1561027917/sortBy=mostRecent/json)):
  - "a subscription service to only see half of the sales data is outrageous… i could just filter by sold on ebay for free" (2026-04-18)
  - "I just want something I can check my cards on that doesn't cost $10 a month!!" (2026-08-15)
  - "I regret paying my yearly subscription" after a redesign (2026-04-12)
- Collectr:
  - "the subscription is not worth it. There search engine… is terrible… camera function is also beyond useless" (2026-10-24)
  - "Exports are not working. I pay a premium for Collectr Pro, and one of the main features for pro is not working" (2026-11-24)
- Ludex:
  - "Having to subscribe to see your own collection is ridiculous" (2026-08-09)
  - "Why am I paying $9.99 a month for an app that can't identify cards" (2026-09-29)
  - "Canceled subscription and still took $90" (2026-11-11)
- HoloDex:
  - "wasted $35 when there are free apps like price charting that actually work" (2026-09-20)
  - "I hate the paywall to use the grading system. Only reason I got app was for that." (2026-09-07)
- CollX: "Worthless unless you want to pay $10 a month just to keep an inventory." (2026-10-11)
- CCN: "You should not have to pay to see what's in stock or sold out" (2026-11-14)
- Ludex vs others: "Love this app… you don't have to pay for anything unlike other card scanning apps" (2026-10-16), i.e., free is a selling point against paid rivals.
- PSA grading: "at these price levels and turnaround times, it's not worth it"; "the payoff is now worse than playing scratchers" (Collectors Universe forum, 2026-02-10) — [thread](https://forums.collectors.com/discussion/1120795/another-price-increase-with-less-service)
- Reviews mentioning paid-but-not-recognized or subscription/login failures appear for Card Ladder, Market Movers, PriceCharting, CollX and HoloDex (Sept–Nov 2026).

### Inferences
- "Worth it" maps to three jobs:
  1. getting product (restock),
  2. making or saving money (vendor POS and P&L, marketplace credits, accurate comps),
  3. scale (unlimited scans for big collections).
  Plain "see what my cards are worth" is treated as something that should be free, and it has free competitors (Shiny, Ludex until Aug, TCGplayer, PriceCharting web).
- Most "not worth it" reviews are about reliability, not price: a paid feature that fails, or a subscription that isn't recognized. Delivering the paid feature dependably seems to matter more than the price point.
- People ask for family plans (about +$5–$10 per seat) and lifetime options ($99–$120), and few apps offer them.

### Gaps
- Reddit and YouTube "is it worth it" discussions from 2026 were not mined; my one search found no Collectr-price Reddit threads.
- Google Play reviews were not re-mined for this pass.
- Conversion rates and subscriber counts are not public for any app. The only adoption figures are ratings counts and self-reported member claims (Market Movers "75,000+", PokeNotify "25,000+").
