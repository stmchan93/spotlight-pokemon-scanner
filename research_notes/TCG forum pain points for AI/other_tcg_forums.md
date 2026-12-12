# Collector pain points on non-Reddit forums: One Piece, Lorcana, MTG

Method note: these come from about 25 searches and fetches across ResetEra, MTG Salvation, Blowout Cards Forums, BoardGameGeek and Disney Pin Forum. Reddit and app-store reviews were excluded.
- **Blocked:** BoardGameGeek and Disney Pin Forum returned HTTP 403 to the fetcher.
- **Empty:** Blowout Cards Forums pages came back empty, probably because they are rendered by JavaScript.
- **Not found:** no Arlong Park card-game threads turned up.

Quotes marked **[fetched]** were pulled from the full thread page. A small model did the extraction, so they are very likely verbatim but were not checked character by character. Quotes marked **[snippet]** come only from search-result summaries of pages I could not open. Treat those as lower confidence.

The forum record for One Piece and Lorcana is thin and skews toward 2023 to early 2025, around each game's launch and hype cycle. The MTG Salvation material is mostly old (2017–2022). Each quote is labelled with its year.

Recurrence counts are the number of distinct threads I found raising the pain point, not total posts.

## Key question: card identification (parallels, alt arts, manga rares, foils, JP vs EN, Enchanted, set codes)

### Takeaway
On forums, identification shows up mainly in MTG, as "too many versions" overwhelm: hard to recognise printings, hard to find things, hard to value trades. I found no One Piece or Lorcana forum thread specifically complaining that variants are hard to identify. Those communities talk about variants as price objects (manga rares, alt arts, Enchanteds) rather than as an ID problem. Recurrence: MTG 2–3 threads; One Piece and Lorcana 0 identification threads, though 3+ threads treat alt arts and manga rares as the price outliers.

### Cited Findings
- MTG, 2020: "Today, I feel completely overwhelmed with the amount of different printings and promo's of cards." (Kuberr, Apr 11 2020) [fetched] — [MTG Salvation: increased amount of special versions](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)
- MTG, 2020: "Everytime they print new art on an old card, they make it harder to recognize the cards and remember what they all do." (FunkyDragon, May 6 2020) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)
- MTG, 2020: "i also find it makes memorizing cards and what they do via art next to impossible." (Xcric, May 28 2020) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)
- MTG, 2020: "For me its just the trying to figure out where to find certain things." (5colors, May 8 2020) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)
- MTG, 2020, on trade value: "When trying to trade them away you suddenly have to take into account that some players only want the showcase version" (Kuberr) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)
- MTG: a separate MTG Salvation cube-forum thread is about finding "fancy versions" of cards on Scryfall. The search summary says players build complex search strings to filter special prints. [snippet] — [MTG Salvation: Finding fancy versions of our cube cards on Scryfall](https://www.mtgsalvation.com/forums/the-game/the-cube-forum/pauper-peasant-discussion/831172-finding-fancy-versions-of-our-cube-cards-on)
- MTG, 2017: tools lag on supplemental products. "Probably the biggest issue with the program is the slow updates for supplemental products." Also: "smaller releases (FTV, Commander, Masters sets, etc.) need to wait to be put into the program" (WizardMN, 2017) [fetched] — [MTG Salvation: best way to digitally catalog a 20k+ collection](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k)
- MTG, 2017: another poster praises a tool because "It even has some cards that are not on the Gatherer for some reason (like the promo schemes from the first Archenemy)." (DarkWolff) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k). A separate thread title is itself a pain point: "Looking for cross platform collection manager, that knows about non-gatherer cards too (FNM, etc)" — [MTG Salvation thread](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/784890-looking-for-cross-platform-collection-manager-that)
- One Piece, 2023: a variant identified only after the pull: "Finally got my box in the mail from a friend and I got a manga ace?!?! This thing feels cursed" (Kyou, Mar 17 2023) [fetched] — [ResetEra: One Piece TCG best-selling product on TCGplayer, p2](https://www.resetera.com/threads/one-piece-tcg-had-the-best-selling-product-on-tcg-player-in-the-month-of-december.676201/page-2)
- One Piece, 2023: "cards like Ace's rarest version going for the equivalent of $3,000+" (Valkerion, Feb 8 2023) [fetched] — [same thread](https://www.resetera.com/threads/one-piece-tcg-had-the-best-selling-product-on-tcg-player-in-the-month-of-december.676201/page-2)
- One Piece: the gap between Japanese and English parallels is documented in market editorial rather than forum complaint. SNKRDUNK articles note parallel versions that exist in one language but not the other (for example a Kaido parallel) [snippet] — [SNKRDUNK magazine](https://snkrdunk.com/en/magazine/?p=297418)

### Inferences
- Visually similar variants with very different prices (a manga Ace worth thousands next to a cheap base print) are exactly where scanner identification carries the most value. Getting the variant wrong costs a lot more in One Piece than in Lorcana.
- Two things the MTG overwhelm posts imply generalise: you can't recognise the art, and "some players only want the showcase version." AI could genuinely help by explaining in plain language which version this is and why it's worth more or less. That's a fit for Ekalight's chat assistant and variant-aware scanning.
- **Closed loop: "What did I pull?"** After a scan, show the variant name, a short reason it's distinct (for example "manga rare: comic-panel background"), and its price relative to the base print. Offer "add to collection" and "set a price target". The return trigger is a watchlist alert when that variant moves.
- **Already covered elsewhere:** Collectr and TCGplayer scanners claim variant detection, and Dreamborn's Companion scans Lorcana. Explaining the difference in plain language is less common.

### Gaps
- No One Piece or Lorcana forum thread specifically about misidentifying parallels, Japanese vs English, or Enchanted vs regular foil. The relevant forums were blocked (BGG, Disney Pin Forum) or empty (Blowout). The discussion probably lives on Reddit and Discord, which were out of scope or unreachable.
- MTG identification complaints are from 2020. No 2023–2026 MTG Salvation thread was found (MTG Salvation activity has declined).

## Key question: tracking collections across games, and tool support for newer games

### Takeaway
Forum users still stitch tools together: a scanner, then an export to a deck site or spreadsheet, plus manual cataloguing. For Lorcana, the default tracker was the web tool Dreamborn.ink and not an app. I found no forum thread explicitly asking for one tracker across several games. Recurrence: 4 threads on cataloguing and tool pain; 0 on cross-game tracking.

### Cited Findings
- Lorcana, 2023: "Do you guys have a preferred collection tracking app?" (Ruck, Sep 2 2023). Reply: "Not an app but I'm using dreamborn.ink". Also: "I like that once you have your collection in you can browse decks and see how much of it you own" (Chucker) [fetched] — [ResetEra Lorcana OT p17](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana, 2023: "Cataloged everything and I'm missing 32 cards, not counting the full arts or promos" (Ruck, Sep 2 2023) [fetched] — [same page](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana, undated: a Disney Pin Forum collector says that once they started going for full series they "got overwhelmed". The search summary says they split sets into binders and log near-complete sets in Dreamborn. [snippet; page 403] — [Disney Pin Forum: Lorcana collectors/players](https://www.disneypinforum.com/threads/lorcana-collectors-players.79921/)
- Lorcana: the community has built side tools to fill gaps. One is a Python script that takes a Dreamborn export and "generates composite images highlighting collected and missing cards" (from the repository description, not a forum post) — [GitHub LorcanaCardCollector](https://github.com/entchen66/LorcanaCardCollector). A Lorcana tools directory lists several dedicated collection trackers. — [loreboard.ink collection trackers](https://loreboard.ink/categories/collection_tracker)
- MTG, 2017: "I obviously don't want to manually catalog over 20,000 cards, but I don't see any way to do is automatically." Also: "I was really hoping there was an easy to use scanner out there that would identify it". On Decked: "the scanning feature is a pay feature." (DarkWolff) [fetched] — [MTG Salvation 20k+ catalog thread](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k)
- MTG, 2017, on merge prompts during data entry: "there was always a prompt asking me if I wanted to merge the new card in with the existing card" (WizardMN) [fetched] — [same thread](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k)
- MTG, 2022: a returning player valued a collection with Delver Lens at "$4306.11", with "$2910 of it comes from 5 revised dual lands". The same poster said "I'm LOST on where to start." and "I'm in the process of building up a digital database of what I have" (Steve Rogers, Aug 2022) [fetched] — [MTG Salvation: Unfrozen MTG player from the 90s](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/827508-unfrozen-mtg-player-from-the-90s-needs-serious)
- MTG: the usual pattern is a scanner plus an export to a deck site. One tool thread advertises export "as .json, .txt, .csv, and import it to specific MTG websites, like for example Moxfield or Archidekt" — [MTG Salvation: Tapps Tracker](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/mtg-arena/838821-tapps-tracker-a-mtg-arena-tracker-for-windows-and)

### Inferences
- "The value is concentrated in 5 cards" (the dual lands) plus "I'm lost on where to start" is a strong AI-assistant moment. After a bulk scan, the assistant could say "these 5 cards are 68% of your value; sleeve them, and here's what to do with the rest."
- **Closed loop: "Inherited/rediscovered collection triage".** Bulk scan, then an AI summary of where the value sits and what is bulk, then an action list (protect, grade-check, sell, keep). Returning users get a valuation update. Delver Lens covers scanning and value for MTG only. Collectr is multi-game but doesn't do triage advice.
- The game-specific trackers (Dreamborn for Lorcana, Moxfield/Archidekt for MTG) are deck-builder-first. Multi-game is a real differentiator for Ekalight, but forum users didn't explicitly ask for it. Validate demand before leading with it.

### Gaps
- No forum evidence for or against multi-game tracking demand.
- No forum complaints found about Collectr, the TCGplayer app or the Dragon Shield app specifically. Those complaints live on Reddit and app stores, which were excluded.

## Key question: pricing trust for newer or volatile games (spikes, reprints, hype cycles)

### Takeaway
Lorcana and One Piece forum posters constantly ask whether to buy singles now or wait. They watch prices swing with restocks and reprints: Enchanteds hit lows after restocks, and sealed traded under MSRP. Older MTG threads distrust buylist and market prices and suspect buyouts by vendors. Recurrence: Lorcana timing and volatility 3 threads/pages; One Piece price-level complaints 3 threads; MTG price-legitimacy and buyouts 4+ threads.

### Cited Findings
- Lorcana, 2024: "are singles prices for First Chapter likely to keep going down or should I pull the trigger now?" (Ruck, Jan 11 2024). Also: "but my brain can't get over the 6+ packs in cost for one card lol" [fetched] — [ResetEra Lorcana OT p35](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-35)
- Lorcana, 2024: "Enchanteds are the lowest they've ever been, boxes sell for under MSRP on TCGPlayer" (Chucker, Jan 12 2024). Also: "flippers got burned hard on floodborn and were turned off to the whole thing after first chapter restocked as well." (DrScruffleton) [fetched] — [same page](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-35)
- Lorcana, 2024: "Amber Mufasas shooting up in price, at least $24 a pop now." Also: "Was able to get my play set for $40 total, a couple weeks ago, but even I thought that was a bit steep at the time" (TheSkullPrince, Jan 17 2024) [fetched] — [same page](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-35)
- Lorcana, 2023: "Time to wait for singles to get cheap :)" (Ruck), followed by "Singles going up in prices though at the moment." (GuitarGuruu, Sep 3 2023) [fetched] — [ResetEra Lorcana OT p17](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- One Piece, 2023: "Card prices in US are pretty ridiculous too and keep rising because of no more boosters being released." (Kusagari). Also: "Can't believe how much these cards are selling for." [fetched] — [ResetEra One Piece best-seller thread p2](https://www.resetera.com/threads/one-piece-tcg-had-the-best-selling-product-on-tcg-player-in-the-month-of-december.676201/page-2)
- One Piece, 2025: "The optcg has been a nightmare for nearly it's entire existence." Also: "but PRB01 and now the price gouging on OP09 has proven otherwise." (DoshinGuy, Jan 9 2025) [fetched] — [ResetEra: Pokemania returns p4](https://www.resetera.com/threads/pokemania-returns-as-pokemon-tcg-sells-out-and-prices-skyrocket.1073853/page-4)
- MTG, 2018: buylist prices lag spikes. "A speculative spike will take months if not longer to become legitimate and have stores increase their buylist price." (WizardMN, Jan 9 2018) [fetched] — [MTG Salvation: Buylist Market Price, an excuse for dealers to rip you off?](https://www.mtgsalvation.com/forums/market-street/market-street-cafe/787935-buylist-market-price-an-excuse-for-dealers-to-rip)
- MTG, older (year not captured; the search summary cites late 2012): vendor-buyout suspicion. "People said they did exactly that with the Zendikar fetch lands in late 2012, causing them to quadruple in price." [snippet] — [MTG Salvation: Is it true that SCG buys out cards to inflate prices](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/493978-is-it-true-that-scg-buys-out-cards-to-inflate). Related threads: [SCG business practices](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/529242-scg-business-practices-by-mtgprice), [Wizards controlling secondary market prices](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/783274-wizards-is-controlling-secondary-market-prices-and)
- MTG, organic vs artificial buyouts: the MTG Salvation-hosted Magic Market Index article separates organic spikes ("the ebb and flow of a card's usage takes a sudden and dramatic upswing") from artificial ones [snippet] — [MTG Salvation: Magic Market Index, Inventions buyout](https://www.mtgsalvation.com/articles/49718-magic-market-index-inventions-buyout)

### Inferences
- Collectors keep asking two questions: is this spike real, and should I buy now or wait? AI can help honestly by explaining, not predicting. For example: "price up 40% in 7 days; volume thin, 3 sales; a restock was announced." The What-to-buy research in memory found that buy signals failed a backtest after fees, so "should I wait?" answers must stay descriptive, not advice.
- **Closed loop: "Wait-for-it" target.** When a user hesitates on a single, offer to set a watchlist target at X. Alert when it is hit, and include a context line about why it moved (restock, reprint, tournament). Ekalight already has watchlist price targets; the "why it moved" explanation is the new part. Collectr and TCGplayer show prices and price alerts, but not explanations.
- **Spike-legitimacy badge.** Flag a price as "thin-volume spike" when few sales drive a large move. That addresses the MTG buyout distrust and transfers to One Piece and Lorcana hype cycles.

### Gaps
- No 2023–2026 forum threads about tournament-driven spikes in One Piece or Lorcana specifically.
- No forum quotes about Lorcana reprints of Enchanteds (Ravensburger's reprint policy discussion was not found).

## Key question: product availability, scalping, MSRP vs market, sealed decisions

### Takeaway
This is the most frequently recurring pain point in the forum record for both newer games, especially at launch. Recurring themes: sold-out shelves, per-person limits, store-side markups, preorders cancelled or repriced, and notifications for stock that never existed. Many posts end in the same coping strategy: "just buy singles", or "wait a month for the restock." Recurrence: Lorcana 5+ threads/pages; One Piece 4+ threads.

### Cited Findings
- Lorcana, 2023: "Got a ton of Target notifications overnight, but doubt anything was actually in stock." (Kevin360). Reply: "Same, never managed to see anything actually in stock." (Chucker, Sep 3 2023) [fetched] — [ResetEra Lorcana OT p17](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana, 2023: "My local game store was trying to charge $38 per starter deck." (Polynaut). Also: "Found out my LGS is selling six packs per person per day for $8.99." (Shrennin). And: "Hot topic stocked packs at 5 AM, they are charging $9.90 per pack and they sold out" (DrScruffleton) [fetched] — [same page](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana, 2023: "I hate how many people are just abusing the scarcity." (Terraforce). Also: "with the combination of Disney speculation resellers and TCG speculation resellers" (Chindogg) [fetched] — [same page](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana, 2024, later easing: "If it is scarce, set 2 has definitely taught us we only have to wait a month." (MrMattatee). Also: "Trove, Box, and Gift set already preordered at MSRP. Don't have to run around at launches anymore." (SealedSeven, Jan 18 2024). And: "Props to Ravensburger for fixing the supply issues (for now)." (KNZFive, Feb 12 2024) [fetched] — [ResetEra Lorcana OT p35](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-35)
- Lorcana, 2025, oversupply phase: "Maybe consider buying the Lorcana products sitting on shelves. Kinda sad." (Katamari, Jan 13 2025) [fetched] — [ResetEra Pokemania p4](https://www.resetera.com/threads/pokemania-returns-as-pokemon-tcg-sells-out-and-prices-skyrocket.1073853/page-4)
- Lorcana, 2023: BGG thread titles "Disgusted at Miniature Market's Lorcana Prices", "Extremely Disappointed in Ravensburger" and "Availability will the game die off?" A search snippet quotes "cancelled my preorder as I [was] something like 70th in line". [snippet; BGG 403] — [BGG Disgusted at Miniature Market](https://boardgamegeek.com/thread/3138234/disgusted-at-miniature-markets-lorcana-prices), [BGG Extremely Disappointed](https://boardgamegeek.com/thread/3137072/extremely-disappointed-in-ravensburger), [BGG Availability](https://boardgamegeek.com/thread/3145965/availability-will-the-game-die-off)
- Lorcana, Nov 2023: a ResetEra news thread covers Disney Lorcana's online sales event ending "in disaster after DDoS attack" — [ResetEra thread](https://www.resetera.com/threads/november-21-2023-polygon-disney-lorcana%E2%80%99s-online-sales-event-ends-in-disaster-after-ddos-attack.787959/)
- One Piece, 2023: "Seems sold out everywhere." (Tater). Also: "My Target is so ransacked that I have no idea if they've even got them in because there's no sign of them anywhere." (mrmoose). And: "Not worth paying the markups for starters or a box." Also: "if you want to play, buy singles. They're dirt cheap besides some of the alt art cards." (Feb 2023) [fetched] — [ResetEra One Piece best-seller p2](https://www.resetera.com/threads/one-piece-tcg-had-the-best-selling-product-on-tcg-player-in-the-month-of-december.676201/page-2)
- One Piece, 2024: Blowout Forums posters report paying about 2x MSRP to preorder, and stores "taking pre-orders and not filling them and canceling and selling at higher prices" (Jan 2024) [snippet; page rendered empty] — [Blowout Cards Forums One Piece TCG p4](https://www.blowoutforums.com/showthread.php?p=19240273)
- General TCG, 2025: "The scalpers have come back in full force and ruined the fuck out of everything." (DoppelGengar, Jan 12 2025). Also: "This investing nonsense is so bad for the hobby." (Dreavus) [fetched] — [ResetEra Pokemania p4](https://www.resetera.com/threads/pokemania-returns-as-pokemon-tcg-sells-out-and-prices-skyrocket.1073853/page-4)
- General: a ResetEra thread titled "I watched several scalpers pick over the TCG section of a grocery store within a span of 5 minutes" — [ResetEra](https://www.resetera.com/threads/i-watched-several-scalpers-pick-over-the-tcg-section-of-a-grocery-store-within-a-span-of-5-minutes.1285869/)

### Inferences
- AI's role is limited. Stock is a supply problem, and AI can't conjure product. The defensible help is decision support at the moment of hesitation:
  - What does this pack cost versus its expected value?
  - Is this LGS or box price above market?
  - Is it cheaper to buy the singles you actually want? The forum consensus answer is "buy singles."
- **Closed loop: "Sealed vs singles calculator".** Scan or search a sealed product, then show market price, MSRP and pack expected value. Show the cost to buy your missing cards from that set as singles, then a one-tap watchlist on those singles. The "What-to-buy" memory says pack expected value is doable. This targets the "6+ packs in cost for one card" mental math.
- Ekalight's card-show guide could also cover where sealed product is at the show, but no forum evidence supports that specifically.
- **Already covered elsewhere:** stock trackers and Discord restock bots exist. TCGplayer shows sealed market prices, but not set-completion cost against sealed expected value.

### Gaps
- No forum data on One Piece 2025–2026 availability beyond the Jan 2025 OP09 "price gouging" comment.
- BGG content could not be fetched directly. Those quotes are from search snippets only.

## Key question: set completion, playsets, master sets, knowing what you still need

### Takeaway
Completion is tracked mostly by hand (cataloguing, then counting what's missing) or in Dreamborn. People exclude foils, full arts, promos and Enchanteds from "complete" because those are too expensive. "Collect everything" is felt to be infeasible. Recurrence: 4 threads.

### Cited Findings
- Lorcana, 2023: "Cataloged everything and I'm missing 32 cards, not counting the full arts or promos" (Ruck, Sep 2023) [fetched] — [ResetEra Lorcana OT p17](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17)
- Lorcana: a BGG thread titled "Is it possible/feasible to collect all cards in non-rare versions?", where the poster says "I'm a completionist" [snippet; 403] — [BGG](https://boardgamegeek.com/thread/3681814/is-it-possiblefeasible-to-collect-all-cards-in-non)
- Lorcana, 2024: playset cost: "Was able to get my play set for $40 total" (TheSkullPrince, Jan 2024) [fetched] — [ResetEra Lorcana OT p35](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-35)
- Lorcana: collectors split sets into binders and log near-complete sets in Dreamborn [snippet] — [Disney Pin Forum](https://www.disneypinforum.com/threads/lorcana-collectors-players.79921/). Third-party "missing cards" tools exist (Foilfolio advertises regular and foil tracking plus missing cards) — [foilfolio.com](https://foilfolio.com/). Users also publish shared "Missing cards" decks on Dreamborn as a workaround — [Dreamborn: Missing cards deck](https://dreamborn.ink/decks/CSfKE49ZdF6YmlfS49ZF)
- MTG, 2020: completion gets diluted by collector-only variants. "Having all the cards in the same set, and cards not in regular booster packs is essentially FRAUD against the customer" (TheOnlyOne652089, May 8 2020) [fetched] — [MTG Salvation special versions](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/817086-what-is-the-general-opinion-on-the-increased)

### Inferences
- People define "complete" differently: base only, base plus foils, master set, or playset ×4 for Lorcana and ×4 for One Piece. That points to configurable completion scopes. Ekalight's set progress is currently "any printing, secret-inclusive", so a scope toggle (base / master / playset) would match how people actually talk.
- **Closed loop: "Missing-N".** Set progress shows "32 missing; $X to finish base, $Y to finish master." One tap watchlists all missing cards with targets. Price-drop alerts on missing cards bring the user back, and progress ticks up after each scan. Ekalight already has set progress and watchlist, so the new piece is bulk "watch my missing cards" plus cost to complete per scope. Dreamborn and Foilfolio show missing cards but don't price the remaining cost or alert on it.

### Gaps
- No One Piece forum discussion of set or master-set completion found.

## Key question: MTG finance pain that generalises (buylists, spread, timing, bulk)

### Takeaway
MTG forum posters resent buylist spreads ("rip off") but acknowledge stores need margin. Buylist prices are seen as lagging spikes. Experienced players use "below 50% is suspicious" as a rule of thumb. Bulk is near-worthless. All of this transfers to One Piece and Lorcana as those markets mature. Recurrence: 3 threads on spreads and buylists, plus article-level evidence.

### Cited Findings
- MTG, 2018: "Buylist Market has thrown that all away now. Now shop's have an "accepted" way to rip of the player." Also: "the current play base has just rolled over and died, accepting what meager scraps they get." (Stoogeslap, Jan 8 2018) [fetched] — [MTG Salvation buylist thread](https://www.mtgsalvation.com/forums/market-street/market-street-cafe/787935-buylist-market-price-an-excuse-for-dealers-to-rip)
- MTG, 2018: counterpoints. "If you want to get list prices for cards, list cards instead of buylisting them." (Weebo). Also: "I would say if someone is offering lower than 50% in general, there is probably cause for concern" (WizardMN). And: "The thing to remember is that a store needs to make money too." [fetched] — [same thread](https://www.mtgsalvation.com/forums/market-street/market-street-cafe/787935-buylist-market-price-an-excuse-for-dealers-to-rip)
- MTG: industry rule of thumb (article, not forum): spreads on tournament staples are "generally between 25 and 35 percent", and around 50% on fringe and casual rares [snippet] — [MTGGoldfish: using your tools, buylists, spreads and foil multipliers](https://www.mtggoldfish.com/articles/using-your-tools-buylists-spreads-and-foil-multipliers)
- MTG: thread title "Do you trade/sell off the low or mid value? I think someone is getting ripped off for their Ugin" — [MTG Salvation](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/612201-do-you-trade-sell-off-the-low-or-mid-value-i-think)
- Bulk: per a guide, Card Kingdom's bulk purchasing was paused at one point, and played commons and uncommons under about $0.05 count as bulk [snippet; guide, not forum] — [underpriced.app: where to sell magic cards](https://www.underpriced.app/blog/where-to-sell-magic-cards)

### Inferences
- The generalisable pain is not knowing what a fair offer is when selling or trading at a show or to a local game store (LGS).
- **Closed loop: "Fair-offer check".** Scan a card or a stack at a show, then show market, typical buylist range (for example 50–75% of market for staples) and the offer the user received. Then: accept, counter, or list it yourself. After the sale, log it, and the realised value feeds a "what I've sold" history.
- This fits Ekalight's show guide and the buylist-led marketplace plan. AI can help by explaining the spread rather than just showing numbers, for example "they're offering 42%; typical for this card is 55–65%."
- **Already covered elsewhere:** TCGplayer shows market price. Buylist-comparison sites exist for MTG (MTGGoldfish, MTGStocks, Card Kingdom), but nothing in-app at a show for One Piece or Lorcana.

### Gaps
- No 2023–2026 forum threads on buylists or spreads for One Piece or Lorcana. Those buylist markets are younger, and the discussion is likely on Discord.
- MTG Salvation finance threads are old (2018 and earlier). Current MTG finance discussion has largely moved to Reddit, Discord and podcasts, all out of scope.

## Key question: what forum users say about existing tools

### Takeaway
Forum mentions of tools are sparse and mostly positive about free scanners and web trackers: Delver Lens for MTG, Dreamborn.ink for Lorcana. The complaints are about paywalled scanning, slow database updates for supplemental products, and having to stitch tools together. I found no forum-sourced complaints about Collectr, the TCGplayer app or the Dragon Shield app. Recurrence: 5 threads mention tools.

### Cited Findings
- Delver Lens: "Delver Lens that very quickly scans cards and can export the list to other software suites." "Seems to work pretty well." (2017). Also "Delver lens. Free app" (Scottyj55555, 2017) [fetched] — [MTG Salvation 20k+ catalog](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k). A 2022 user valued an entire collection with "the wonderful MTG Card Scanner Delver Lens app" [fetched] — [MTG Salvation Unfrozen 90s player](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/827508-unfrozen-mtg-player-from-the-90s-needs-serious)
- Delver Lens subscription, 2017: a user called it "monthly subscription based", which they felt was too costly for inventory alone [snippet] — [MTG Salvation Delver Lens thread](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/mobile-apps/704767-delver-lens-app-to-digitize-collections)
- Decked, 2017: "the scanning feature is a pay feature." [fetched] — [MTG Salvation 20k+ catalog](https://www.mtgsalvation.com/forums/magic-fundamentals/other-magic-products/third-party-products/778396-what-is-the-best-way-to-digitally-catalog-a-20k)
- Scryfall, 2022: "I find the website Scryfall to be the most useful website when it comes to quickly price-checking all of my cards." (Kryptnyt) [fetched] — [MTG Salvation Unfrozen 90s player](https://www.mtgsalvation.com/forums/magic-fundamentals/magic-general/827508-unfrozen-mtg-player-from-the-90s-needs-serious)
- Dreamborn.ink, 2023: "Not an app but I'm using dreamborn.ink" (Chucker) [fetched] — [ResetEra Lorcana OT p17](https://www.resetera.com/threads/disney-lorcana-trading-card-game-ot-all-that-glimmers-is-not-gold-but-could-be-worth-a-lot-on-ebay.746743/page-17). Dreamborn now has a Companion scanner app that syncs to a Dreamborn collection (directory listing, not a forum post) — [loreboard.ink: Dreamborn.ink Companion](https://loreboard.ink/tools/dreamborn-ink-companion)

### Inferences
- MTG users value free and fast scanning above all, and resent paywalled scanning. This matches the Collectr "35-lifetime-scan cap" complaint already in Ekalight's competitor research.
- For Lorcana, Dreamborn's moat is "see how much of a deck you own" (owned-vs-deck overlap). Ekalight lacks deck features. An AI assistant could ask "which top meta decks am I closest to building?", which would be a novel crossover for players.

### Gaps
- No forum-sourced opinions on Collectr, the TCGplayer app, the Dragon Shield app, Moxfield or Archidekt collection features, or One Piece-specific apps. Those discussions are on Reddit, app stores and Discord, all excluded.
- No forum evidence from 2023–2026 on scanner accuracy for One Piece or Lorcana.

## Cross-cutting ranking (by recurrence in this forum sample)
1. Availability, scalping and MSRP vs market (Lorcana 5+, One Piece 4+). Mostly launch-phase; AI help is weak, decision-support help is moderate. Recommended loop: sealed-vs-singles calculator feeding a watchlist on missing singles.
2. Buy now or wait, and price volatility (Lorcana 3, One Piece 3, MTG 4+). Explaining why a price moved, plus watchlist targets. Strong fit with existing Ekalight features.
3. Too many variants: recognising them and valuing them in trades (MTG 2–3; One Piece implicit through manga and alt-art price outliers). Scanner plus plain-language variant explanation.
4. Set completion and what's missing (4). Scoped completion (base / master / playset), cost to complete, and bulk-watch of missing cards.
5. Cataloguing large or old collections (MTG 3). Bulk scan, then AI triage of where the value is.
6. Fairness of buylists and spreads (MTG 3). Fair-offer check at shows, which ties into the buylist-led marketplace.

**Bottom line:** the forum evidence is real but sparse and dated. Ideas 2–4 rest on the strongest current-era (2023–2025) quotes. Treat everything here as directional, not quantified.
