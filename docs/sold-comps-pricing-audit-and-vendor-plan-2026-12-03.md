# Sold-comps pricing: audit, Komp teardown, vendor plan (2026-12-03)

## In plain English

**Have:** raw main price from TCGplayer (via tcgcsv), condition and graded prices from Scrydex, PokemonPriceTracker graded sold listings (built, not deployed), and an eBay "look up a sold item" check (built, not deployed).

**Problem:** for high-value cards the app's price is wrong most of the time. TCGplayer only counts TCGplayer sales, and expensive, vintage and graded cards rarely sell there.

**Need:** a sold-comps feed (eBay plus auction houses), and a price waterfall that uses it for high-value cards and shows "based on N sales".

## 1. Audit: live app price vs eBay sold (raw, Near Mint)

43 high-value cards, checked against production `/raw-pricing-matrix` on 12/3.

| Result | Cards |
|---|---|
| Within 25% of eBay sold | **10 (23%)** |
| App too low by more than 25% | 16 |
| App too high by more than 25% | 10 |
| No app price at all | **7** (about $37K of eBay value) |

- **Gold Stars:** 20 of 24 wrong or missing.
- **e-Card:** 4 of 4 off.
- **One Piece:** 5 of 7 off. Crew Luffy EB04-061 shows $11 vs about $13K.
- **Lorcana:** 4 of 8 off, mostly too high.
- **Errors run both ways,** so a scaling fix won't work.
- **Not covered:** graded cards (the next audit). 4 Lorcana promos were skipped because the app entry was ambiguous.

**How the eBay figures were taken:** median of the main cluster of recent raw sold listings. Graded, lots and proxies were filtered out, and One Piece titles were checked by hand. The e-Card figures come from PriceCharting's eBay sold table.

| Group | Card | eBay sold | App | TCGplayer | App vs eBay |
|---|---|---|---|---|---|
| Gold Star | Rayquaza ☆ | $12,000 | **none** | — | missing |
| Gold Star | Torchic ☆ | $10,859 | $4,000 | — | -63% |
| Gold Star | Espeon ☆ (POP5) | $10,000 | **none** | — | missing |
| Gold Star | Pikachu ☆ | $9,000 | $900 | — | -90% |
| Gold Star | Gyarados ☆ | $6,404 | $1,300 | $1,300 | -80% |
| Gold Star | Mudkip ☆ | $5,900 | **none** | — | missing |
| Gold Star | Mewtwo ☆ | $5,000 | $9,200 | $9,200 | +84% |
| Gold Star | Treecko ☆ | $4,500 | **none** | — | missing |
| Gold Star | Charizard ☆ | $2,802 | $1,000 | — | -64% |
| Gold Star | Vaporeon ☆ | $2,653 | $1,400 | $1,400 | -47% |
| Gold Star | Groudon ☆ | $2,300 | $1,000 | $1,000 | -57% |
| Gold Star | Metagross ☆ | $2,294 | **none** | — | missing |
| Gold Star | Mew ☆ | $2,250 | $3,500 | — | +56% |
| Gold Star | Kyogre ☆ | $2,200 | $2,101 | — | -5% |
| Gold Star | Alakazam ☆ | $2,008 | $900 | — | -55% |
| Gold Star | Celebi ☆ | $2,000 | $1,300 | $1,300 | -35% |
| Gold Star | Suicune ☆ | $1,954 | $1,100 | $1,100 | -44% |
| Gold Star | Jolteon ☆ | $1,951 | $2,374 | $2,375 | +22% |
| Gold Star | Flareon ☆ | $1,625 | $1,700 | $1,700 | +5% |
| Gold Star | Raikou ☆ | $1,466 | $1,600 | $1,600 | +9% |
| Gold Star | Registeel ☆ | $1,350 | **none** | — | missing |
| Gold Star | Regirock ☆ | $1,330 | $2,200 | $2,200 | +65% |
| Gold Star | Regice ☆ | $1,270 | **none** | — | missing |
| Gold Star | Entei ☆ | $800 | $1,600 | — | +100% |
| e-Card | Crystal Charizard (Skyridge 146) | $4,973 | $1,500 | — | -70% |
| e-Card | Gengar H9 (Skyridge) | $3,247 | $332 | $4 | -90% |
| e-Card | Umbreon H30 (Skyridge) | $2,200 | $5,000 | — | +127% |
| e-Card | Crystal Lugia (Aquapolis 149) | $1,950 | $4,500 | $500 | +131% |
| One Piece | Luffy OP05-119 manga | $8,500 | $5,000 | — | -41% |
| One Piece | Luffy OP05-119 gold SP | $9,000 | $13,000 | $13,000 | +44% |
| One Piece | Luffy OP05-119 SP | $5,625 | $5,625 | $5,625 | -0% |
| One Piece | Luffy OP13-118 red SAA | $15,000 | $8,000 | $8,000 | -47% |
| One Piece | Luffy EB04-061 crew SP | $13,000 | $11 | — | -100% |
| One Piece | Ace OP13-119 red SAA | $4,000 | $4,400 | — | +10% |
| One Piece | Ace OP02-013 manga | $1,500 | $1,000 | — | -33% |
| Lorcana | Iconic Mickey (Fabled 242) | $7,000 | $4,167 | $4,167 | -40% |
| Lorcana | Iconic Minnie (Fabled 241) | $4,100 | $3,083 | $3,083 | -25% |
| Lorcana | Iconic Buzz (Wilds 241) | $1,893 | $3,462 | $3,462 | +83% |
| Lorcana | Iconic Mickey (Hyperia 241) | $1,750 | $1,901 | $1,901 | +9% |
| Lorcana | Ench. Pooh (Fabled 227) | $1,336 | $1,609 | $1,609 | +20% |
| Lorcana | Iconic Belle & Beast | $1,150 | $1,608 | $1,608 | +40% |
| Lorcana | Iconic Ariel (WITW 241) | $1,350 | $1,607 | $1,607 | +19% |
| Lorcana | Iconic Merida (Wilds 242) | $760 | $1,485 | $1,485 | +95% |

## 2. Komp TCG teardown (public site + public web app only)

- **Stack:** Expo web (app.komptcg.com) + Supabase + Cloudflare. Made by Double Or Nothing Labs LLC.
- **Focus:** graded-first. It scans the slab and reads the cert (PSA/BGS/CGC/TAG). Games: Pokémon, One Piece, Riftbound.
- **Sources (their own claim):** eBay, Fanatics Collect, Goldin, ALT, SNKRDUNK (Japan), Japanese shop buy offers, and card shows. "10M+ verified sales".
- **What they show per sale:** title, price, sale type (including **accepted Best Offer amounts**), source, and same-day dates. Komp Value = latest verified sales with outliers dropped.
- **Takeaway:** their edge is sold-data volume and transparency, not features.

## 3. Sold-comps vendors

Researched from public pages on 12/3. Full notes and sources are in the session report.

| Vendor | Fit | Notes |
|---|---|---|
| **CompsAPI** | **Best** | eBay (8 countries), Goldin, Fanatics, PSA APR, others. Real accepted Best Offer amounts. Parses PSA/BGS/CGC/TAG grades. **Terms allow customer-facing display and storage.** $29/mo (25k req) to $79 (100k). |
| **SellerComps** | Backup | Similar sources plus CardHobby and Mercari. Has Best Offer amounts. $29.99 to $59.99. Terms are thin on display, caching and liability. Get answers in writing. |
| PokemonPriceTracker | Partial | Graded Pokémon only, no Best Offer amounts, commercial use needs the $99 Business plan. |
| PriceCharting | Poor | No individual sales. "Ungraded" means any condition. Internal use only unless you buy a separate license. |
| eBay Marketplace Insights | Not realistic | Limited release. Reportedly closed to new apps since Feb 2026. |
| 130point / Card Ladder / Alt | No API | Possible B2B licensing emails. |

**Risk:** CompsAPI and SellerComps don't say how they collect data, so they are likely scraping. Mitigation: store our own copy, serve comps from our DB, and keep vendor IDs out of the core schema so a vendor swap is cheap. Japan (SNKRDUNK, Mercari JP) is still a gap.

## 4. Build order

1. **Trial CompsAPI** (free tier, then $29). Re-run this audit with CompsAPI medians as a third column. Ship only if it beats the current price on most cards.
2. **Price waterfall (backend):** TCGplayer stays for cheap, liquid cards. For high-value (≥$500?), vintage, or no-market cards, use the median of recent clean sold comps. Graded uses sold comps only.
3. **Show confidence on the card page:** "Based on N sales in 30 days" plus the list of recent sales, like Komp.
4. **Catalog gaps:** use high-priced eBay sold titles to find cards missing from Scrydex (prize cards, anniversary sets).
5. **Deploy** the built-but-undeployed PokemonPriceTracker graded comps and the eBay sold-item check as part of step 2.
6. **Graded audit**, then Japan sources.

## 5. Vendor test, same 25 cards (12/3, free tiers)

The truth column is hand-checked eBay raw sales, taken as the median of the main price cluster. That method drops played copies, so it leans Near Mint. Scores count a vendor as right when it lands within 25% of that figure.

| Run | Within 25% |
|---|---|
| SellerComps bulk (keyword, any condition, slabs included) | **12/25** |
| CompsAPI /v1/comps, raw only (`graded=false`, `match=strict`, junk + AI junk filter, 180 days) | 6/25 |
| CompsAPI, raw Near Mint only (`card_condition=nm`) | 2/25. Too thin: titles rarely say "NM", so most cards had 0–4 sales. |
| Best of the two vendors, card by card | 18/25 |

Findings:
- **Raw condition is the real problem, not the vendor.** eBay raw titles rarely state condition. A raw-only median mixes played and Near Mint copies and reads about 40–60% of the NM value on gold stars (Rayquaza: ~$4.9K raw-any vs ~$12–13K NM). SellerComps "matched" on gold stars partly because slabs were mixed in.
- **Version confusion** (One Piece manga/red/gold, crew Luffy EB04-061, Crystal Lugia) breaks plain keyword medians on both vendors. Crew Luffy returned the $13 base card on CompsAPI. `match=strict` helps, but sometimes returns 0.
- **Lorcana Iconics** worked well on CompsAPI raw (Mickey $6.5K, Minnie $3.6K), but not on the SellerComps keyword median.
- **Graded is where comps should be clean** (the grade is in the title, and CompsAPI has grader/grade filters plus Goldin, Fanatics and PSA APR). It hasn't been tested yet. Test it next.

What this means for the build:
1. **Graded:** use vendor comps with grader/grade filters. This is likely good as-is (Komp's whole model).
2. **Raw high-value:** pull individual sales rows, drop slabs and junk, require version words from our catalog (manga / red / gold / iconic / crystal), then take the **upper-cluster median** (the hand method) and show the range and the sale count. Don't trust a plain median.
3. **Raw liquid or cheap:** keep TCGplayer Near Mint market.

Requests used: CompsAPI 50/100, SellerComps 25/100 (free tiers, reset monthly).

## 6. Graded test: PSA 10, app vs SellerComps (12/3)

App = production `/api/v1/cards/{id}?grader=PSA&grade=10` (Scrydex `psa_grade_estimate`). SellerComps = bulk keyword median with "psa 10" in the query (n = number of sales).

| Card | App | SellerComps (n) | Read |
|---|---|---|---|
| Moonbreon 215 | $3,370 | $3,785 (151) | ✅ |
| Rayquaza VMAX 218 | $1,600 | $2,000 (148) | ✅ |
| Giratina V 186 | $2,674 | $3,303 (96) | ✅ |
| Gengar VMAX 271 | $1,954 | $2,153 (103) | ✅ |
| Espeon VMAX 270 | $602 | $650 (106) | ✅ |
| Sylveon VMAX 212 | $530 | $596 (88) | ✅ |
| Umbreon ex 161 | $4,081 | $4,200 (77) | ✅ |
| Charizard ex 199 (151) | $1,053 | $1,275 (217) | ✅ |
| Mew ex 232 | $2,095 | $2,530 (205) | ✅ |
| Pikachu Grey Felt Hat | $2,238 | $2,380 (238) | ✅ |
| Mega Charizard X ex 125 | $1,105 | $1,284 (240) | ✅ |
| Blastoise Base (unl.) | $8,568 | $10,885 (5) | ≈ |
| Elsa Enchanted 207 | $2,765 | $3,000 (48) | ✅ |
| Charizard Base (unl.) | $13,507 | $182 (8) | vendor search failed (junk) |
| Shining Charizard | $22,453 | $72,196 (3) | inconclusive, thin, 1st Ed likely mixed in |
| Lugia Neo Genesis (unl.) | **$221,428** | $300 (93, junk) | **app looks like a 1st Ed PSA 10 price** |
| Gold Star Rayquaza | $205,900 | $11,000 (1) | inconclusive |
| Luffy OP05-119 manga | **$335** | $400 (107, mixed $146–$6,300) | **both wrong**: base card slabs mixed in |
| Zoro OP06-118 manga | **$270** | $2,058 (124, mixed) | **app wrong** (Komp shows ~$4,248) |
| Iconic Mickey 242 | $11,432 | $2,127 (71, mixed) | unclear |

Findings:
- **Modern Pokémon PSA 10 is already fine in the app:** 11/11 within 25%. The app runs about 10–20% low, which looks like staleness.
- **Vintage PSA 10** is thin and messy everywhere. Unlimited vs 1st Edition gets confused (Lugia $221K). Keyword medians fail on the vendor side too. Needs PSA APR / Fanatics / Goldin rows plus edition-aware matching.
- **One Piece graded is wrong in the app:** manga versions get the base card's slab price. Same version problem as raw.
- **Priority order for the build:** (1) version and edition correctness (One Piece printings, 1st Ed vs unlimited), (2) high-value raw NM, (3) vintage graded. Modern graded can wait.
- CompsAPI returned 401 / refused login for ~a day (12/3). It turned out to be their outage, not a ban (see 6b).

### 6b. CompsAPI graded re-run (12/4, after their outage)

`/v1/comps?grader=PSA&grade=10&match=strict&exclude=junk,ai_junk&days=90`, plus PSA Auction Prices Realized (`source=psa`, 365 days) where it had rows.

| Card | App | CompsAPI eBay PSA 10 (n) | PSA APR (n) |
|---|---|---|---|
| Moonbreon 215 | $3,370 | $3,356 (59) | — |
| Rayquaza VMAX 218 | $1,600 | $1,721 (59) | — |
| Giratina V 186 | $2,674 | $2,750 (37) | $2,587 (8) |
| Gengar VMAX 271 | $1,954 | $2,088 (120) | — |
| Espeon VMAX 270 | $602 | $589 (51) | — |
| Sylveon VMAX 212 | $530 | $531 (57) | — |
| Umbreon ex 161 | $4,081 | $4,000 (23) | — |
| Charizard ex 199 | $1,053 | $1,100 (93) | — |
| Mew ex 232 | $2,095 | $2,150 (102) | — |
| Pikachu Grey Felt Hat | $2,238 | $2,281 (155) | $2,175 (82) |
| Mega Charizard X ex 125 | $1,105 | $1,133 (115) | — |
| **Luffy OP05-119 manga** | **$335** | **$6,850 (38)** | **$5,486 (8)** |
| **Zoro OP06-118 manga** | **$270** | **$3,850 (66)** | — |
| Iconic Mickey 242 | $11,432 | $12,000 (32) | — |
| Elsa Enchanted 207 | $2,765 | $2,800 (7) | — |
| Shining Charizard | $22,453 | $29,000 (8) | $20,755 (2) |
| Charizard Base (unl.) | $13,507 | $441 (13), junk/wrong | — |
| Blastoise Base (unl.) | $8,568 | $116 (6), junk/wrong | — |
| Lugia Neo Genesis (unl.) | $221,428 | $2,022 (1) | 0 PSA 10 rows |
| Gold Star Rayquaza | $205,900 | $11,000 (1) | — |

Findings:
- **CompsAPI graded with `match=strict` is clean.** It's within ~5% of the app on all 13 modern Pokémon/Lorcana cards, and it **gets One Piece manga right** (Luffy $6.85K, Zoro $3.85K), where the app shows $335 and $270. PSA APR agrees where it has data.
- **Vintage PSA 10 is too thin in a 90-day eBay window.** Unlimited Base Set returned junk, and Lugia and Rayquaza had 1 sale each. Next: `days=1095`, `source=fanatics` / `goldin` / `psa`, and edition words (`require`, "unlimited" vs "1st edition").
- **CompsAPI beats SellerComps on graded:** clean per-grade filters vs keyword medians that mixed in base cards.
- The earlier lockout was a CompsAPI outage, not a ban. The key worked again on 12/4.
- Requests used: CompsAPI 90/100 (resets 1 Jan), SellerComps 45/100.
