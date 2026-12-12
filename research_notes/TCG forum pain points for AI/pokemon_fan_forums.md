# Pokémon TCG collector pain points on fan forums (Elite Fourum, PokeBeach, PokéCommunity, Bulbagarden)

Method note: about 19 search and fetch calls. Elite Fourum (Discourse) pages could be fetched. PokéCommunity and PokeBeach returned HTTP 403 to direct fetches, so their evidence below comes only from search-result snippets, which are short paraphrases or fragments and should not be read as full verbatim posts. I found no relevant Bulbagarden Forums thread. Reddit and app-store reviews were excluded. "Recurrence" counts the distinct threads I actually saw, so it is a lower bound and does not measure how common the issue is on the forums overall.

## 1. Identifying cards (variants, stamps, 1st Ed vs Unlimited, Japanese, promos, errors)

### Takeaway
Identification pain shows up mostly as authenticity questions ("is this real?") and error/misprint questions ("is this an error, and is it worth anything?"), not as plain "what card is this?" questions. Forums answer these by crowd-sourcing from photos ("send us a pic"). The variant pain is mainly about tracking variants (see section 2).

### Cited Findings
- PokéCommunity replies offer photo-based crowd identification: "If you're unsure of where to classify a card, just send us a pic and we'll help you." (search snippet, date unknown) — [PokéCommunity: Help.. New to this](https://www.pokecommunity.com/threads/help-new-to-this.445777)
- PokéCommunity also crowd-sources prices from photos: "post a picture of each card here, front and back, and give us an approximation of condition. Then, we can give you a price estimate of each!" (snippet, date unknown) — [PokéCommunity: new to tcg help needed](https://www.pokecommunity.com/threads/new-to-tcg-help-needed-please.412038)
- Misprint and error questions recur on Elite Fourum. I saw at least 6 distinct threads: "Pokemon error card is this real lol", "How rare is this Pikachu error/misprint card?", "Ninetales misprint", "Price check on error shadowless dragonair", "Venonat 1st edition jungle line error misprint", and "PSA recognizes missing ink error", plus a "Show off your error cards" megathread that is past page 47. — [EF error card is this real](https://www.elitefourum.com/t/pokemon-error-card-is-this-real-lol/21001); [EF Pikachu misprint](https://www.elitefourum.com/t/how-rare-is-this-pikachu-error-misprint-card/29802.md); [EF Ninetales misprint](https://www.elitefourum.com/t/ninetales-misprint/22544); [EF Dragonair error](https://www.elitefourum.com/t/price-check-on-error-shadowless-dragonair/17887/1); [EF Venonat error](https://www.elitefourum.com/t/venonat-1st-edition-jungle-line-error-misprint/23429); [EF PSA missing ink](https://www.elitefourum.com/t/psa-recognizes-missing-ink-error/40910/7); [EF error megathread](https://www.elitefourum.com/t/show-off-your-error-cards-megathread/15937.md?page=47)
- Forum consensus on errors (snippet): "A random, one off misprint or error on a random and otherwise worthless card will usually not add value." Grading policy also varies, with one older reply saying "PSA doesn't grade this misprint anymore" while BGS and CGC still do. — [EF Ninetales misprint](https://www.elitefourum.com/t/ninetales-misprint/22544.md)
- An identification method cited in a 2017 thread: "always look up the set number on Bulbapedia (or similar websites)" (Quuador, 6 Sep 2017) — [EF identifying fake cards from newer sets](https://www.elitefourum.com/t/identifying-fake-cards-from-the-newer-sets/17741)

### Inferences
- The recurring question combines identity and value: "what exactly is this (variant or error), is it real, and is it worth anything?" A scanner that gives only the card name and a price leaves the variant and error part unanswered.
- AI fit (moderate): a vision model could flag "possible print anomaly" (miscut, missing ink, crimp) and route the user to documented-error references. Claiming that an error is valuable or recognized is risky, because PSA recognition changes over time.
- Closed loop: "Ask the collectors". A low-confidence scan or a user-flagged anomaly is posted as a photo to the social feed or a show-guide vendor. Replies with confirmations update the scan's label (this would also feed Ekalight's `confirmed_card_id` training pipeline). The poster is notified when the community resolves it, and helpers earn reputation. No competitor offers community-resolved IDs as far as I found. Collectr and the TCGplayer app scan, but resolution is single-user.

### Gaps
- I did not reach the specific Elite Fourum "help identifying" threads about 1st Ed vs Unlimited, stamps, or Japanese promo variants. That pain is probably present but is not evidenced here.
- No Bulbagarden evidence was found.

## 2. Set completion, master sets, checklists, tracking owned vs needed

### Takeaway
This is the strongest and most often repeated pain. No app covers everything (Japanese promos, sealed, variants, manual entry), so serious collectors fall back on hand-built spreadsheets and run several tools at once.

### Cited Findings
- "I have been searching for an app that shows me all setlists and promo cards, both English and Japanese … I have experimented with a few apps but they all end up missing something in the end." (pocketmonsterdan, 23 Dec 2022) — [EF How do you keep track of collection progress?](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746). The same quote was reposted in a 2023 thread: [EF Keeping track of your collection](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
- "no app is 100%" (ReganRampage, 26 Apr 2024). They use a combination of platforms. — [EF Collection Tracking Apps](https://www.elitefourum.com/t/collection-tracking-apps/47911)
- "It's missing a lot of japanese promos that i have as well as various sealed product." (1by1collector, 26 Apr 2024). The same poster asked for an app that allows manual product adds and value overrides. — [EF Collection Tracking Apps](https://www.elitefourum.com/t/collection-tracking-apps/47911)
- On Collectr's missing-product backlog: "their missing product form backlog is MASSIVE and they do not move quickly to add anything … requests (including some of mine) that have been sitting without resolution for close to a year or more … it's just not realistic with how many things I can't track through their platform." (justinator, 28 Apr 2024) — same thread
- On TCG Collector: "they don't really do sealed", and its Japanese coverage "has holes too like collectr" (justinator, 27 Apr 2024). On pkmn.gg: "they weren't working on Japanese cards" (khairis, 27 Apr 2024). On Dex: "Raw cards only, no graded or sealed support." (cryingatnight, 5 Aug 2025) — same thread
- "there's no manual entry option, which makes it a bit of a pain to not have everything available." (Versy, on Collectr, 29 Sep 2023). On spreadsheets: "it's a pain to keep those updated." On TCGcollector: "it will be going paid eventually." — [EF Keeping track of your collection](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
- "For me, I just want a way to record if i have the reverse holo of a card as well as the standard print." (silversnorlax204, 7 Jul 2020, older) — [EF What App/Website do you use](https://www.elitefourum.com/t/what-app-website-do-you-guys-use-to-track-your-cards/28382)
- Spreadsheet workaround culture: "I am a big proponent of the spreadsheet because you have total control over how it's formatted" (stagecoach, 23 Dec 2022). Another user suggested variant columns "Japanese / 1st Edition / Shadowless / Unlimited" (hcd). Dyl keeps a wishlist with Language and Desired Grade columns, e.g. "Celebi EX | 5,000 Point Play Promo | Japanese | PSA 10". — [EF collection progress](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746)
- Many community-built trackers exist, which shows the demand: a 151 Master Set Tracker, The Ultimate Scarlet & Violet Tracker (Excel with expert, master, and base set totals plus "market value needed" to finish), a Shinx-line master set tracker including cameos, an in-depth guide titled "How I made my collection tracker", and an Excel collection tracker. There is also a #spreadsheet tag. — [EF 151 tracker](https://www.elitefourum.com/t/151-master-set-tracker/42614.md); [EF Ultimate S&V Tracker](https://www.elitefourum.com/t/the-ultimate-scarlet-violet-tracker/56383); [EF Shinx tracker](https://www.elitefourum.com/t/master-set-tracker-for-shinx/60527); [EF tracker guide](https://elitefourum.com/t/how-i-made-my-collection-tracker-and-you-can-too-an-in-depth-guide/47583); [EF Excel tracker](https://www.elitefourum.com/t/pokemon-tcg-collection-tracker-excel-document/34382); [EF #spreadsheet tag](https://www.elitefourum.com/tag/spreadsheet/2800.md)
- Graded collectors use the PSA Set Registry, "but obviously it's only really useful for PSA graded cards" (pfm, 23 Dec 2022) — [EF collection progress](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746)
- Recurrence: at least 8 distinct Elite Fourum threads, 2020–2025 (listed above), plus several more thread titles seen in search ("How do you catalog your collection?", "Checklist for set collecting", "What does your collection Excel spreadsheet look like?").

### Inferences
- The unmet need is a set of capabilities: full coverage (Japanese promos, sealed, variants), a manual escape hatch (custom items and value overrides), and flexible goal definitions (personal "master sets" such as one Pokémon's line including cameos, language plus target grade).
- AI fit (strong): natural language can define a custom goal ("every Shinx-line card including cameos, English, reverse holos too"), and the assistant builds the checklist from the catalog. AI can also convert a pasted or imported spreadsheet into collection rows.
- Closed loop: a "Goal binder". The user defines a goal in natural language and sees progress (owned, missing, and "$ to complete", which the S&V tracker already computes by hand). Missing cards auto-join the watchlist with price targets. A price alert or show-vendor match leads to a purchase, a scan, a progress bump, and a shareable milestone in the social feed. Coverage: Collectr, Pokellector, and TCG Collector have set checklists, and Ekalight's "Set progress search" (built Nov 2026, staging) covers full-set value. Custom cross-set goals, variant and grade targets, and "missing auto-watch" do not appear in the tools collectors named.
- Manual entry and custom items are a cheap trust win. Their absence is a named Collectr complaint (2023).

### Gaps
- No quantitative usage data (e.g., the share of users who use spreadsheets). The evidence is qualitative only.

## 3. Pricing Japanese, vintage, and promo cards; price trust; knowing what a card is worth

### Takeaway
Collectors distrust app prices, particularly for Japanese cards and for condition mismatches. Many give up tracking value. For Japanese and new promos, prices are worked out by hand from scattered eBay and Yahoo Japan comps plus import costs.

### Cited Findings
- "the prices shown there arent really representative as it also tracks a lot of heavy played cards being sold on ebay." (DjessyNL, 29 Sep 2023, on Pokellector) — [EF Keeping track of your collection](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)
- "Collectr is missing a lot of Japanese cards." (genchiro, 7 May 2023). "Manually updating the value via an Excel sheet also becomes quite a task the more the collection grows." (genchiro). "it's also difficult to track everyday-price for each card." (omic). "the prices are not as accurate as tcgfish but it gives a fairly rough estimate" (knotchi, on Pokedata). "the number will probably be off" (needszeebs). "As for the current value of my collection I have no idea." (skelekorn). "I just remember the 5 cards I own that are worth more than $30 and then call the rest of my collection 10 cent bulk." (coil). All posts are from 7 May 2023. — [EF How do you keep track of the value of your collection?](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383)
- Desired feature: "i like pokedata too because it lets me know when cards i own spike in price" (knotchi, 7 May 2023). The PSA Set Registry app "shows PSA value prices and auction prices that updates regularly" (bigmoneyflameboi) — same thread
- Japanese promo pricing done by hand (search snippets): "better wait few weeks that prices start to settle"; "the going rate is now around 150-160 usd for just the cards on eBay"; on Yahoo Japan "the stamp sheets alone are now selling for more than the retail price". Import costs also matter: "by the time you pay domestic Japan shipping, middleman fees, and international shipping, you'll be at or above the market price." — [EF Adidas stamp Pikachu promo](https://www.elitefourum.com/t/new-japan-pikachu-promo-w-adidas-stamp/12043.md); [EF Japan Post stamp box](https://elitefourum.com/t/japan-post-stamp-box-and-cards/34053/10); [EF Where can I get Japanese booster boxes?](https://www.elitefourum.com/t/where-can-i-get-japanese-booster-boxes/33633.md)
- "Price check" is a recurring thread genre on Elite Fourum (e.g., "Price check Japanese base set booster box", "Price check on error shadowless dragonair"), and the Giant Japanese Market Thread is past page 109 and more than 5,000 posts. — [EF price check JP base box](https://www.elitefourum.com/t/price-check-japanese-base-set-booster-box-mint-edit-sold/63891.md); [EF Giant Japanese Market Thread](https://www.elitefourum.com/t/the-giant-japanese-market-thread/31400/5117.md)
- Error-card value is anecdotal: "a PSA8 sold for $100" (Ninetales misprint) and "$25" (Venonat error) (snippets). — [EF Ninetales](https://www.elitefourum.com/t/ninetales-misprint/22544.md); [EF Venonat](https://www.elitefourum.com/t/venonat-1st-edition-jungle-line-error-misprint/23429)
- Recurrence: at least 5 threads on price trust or price difficulty (2023 value thread, 2023 tracking thread, Japanese promo threads, price-check threads, the Japanese market thread).

### Inferences
- The trust pain is about condition (played sales dragging down an "NM" price) and coverage (Japanese gaps). Ekalight's sold-comps work with verification tiers, condition-aware TCGCSV pricing, and per-printing graded prices targets exactly this. The most effective move is to show the comps behind each price ("why this price") so the user can audit it.
- AI fit (moderate to strong): for thin-data Japanese and promo cards, an assistant could assemble the comp story ("3 eBay sales in 60 days at $150–160, Yahoo JP ¥X ≈ $Y, landed cost estimate") and label it explicitly as an estimate. Per the user's USD-only rule, any JPY input must be shown only as converted USD, or hidden.
- Closed loop: "Spike alerts on owned cards" (explicitly requested above). A daily or weekly digest of the user's movers leads the user to tap a card, review the comps, and either list it, set a target, or grade it via the grading-EV advisor. That is the reason to return. Coverage: Collectr, PriceCharting, and Pokedata have price movement tracking, and the PSA app covers graded cards. The novelty would be comp transparency plus an owned-card action flow.

### Gaps
- No 2025–2026 forum posts were found that specifically complain about Collectr, TCGplayer, or PriceCharting price errors, and no PokeBeach thread on Collectr pricing turned up in search.

## 4. Fakes, counterfeits, resealed and weighed product, verification

### Takeaway
Scams and fakes are endemic and widely experienced. In one 2025 Elite Fourum thread, about 15 of 18 posters on page 1 described being scammed or receiving fakes. Resealed and weighed product is a long-running worry with "no way to confirm" it, and convincing Japanese non-holo promo fakes defeat even experienced collectors.

### Cited Findings
- "It's really not if you will be scammed, but when." (Dyl, 4 Jan 2025) — [EF Have you ever been scammed?](https://www.elitefourum.com/t/have-you-ever-been-scammed/51953)
- Same thread (3–4 Jan 2025): "I bought a Grey Felt Hat Pikachu on Cardmarket, and it turned out to be a fake." (genchiro, who also reported a resealed case and a wrong card). "a site masquerading as Pokémon Center" (ddk). "dud tracking numbers and eBay enables it good and proper" (KabutopsMaster, who also reported a fake Gold Star Espeon). "Fake packs in big chain toy stores." (c0ll3ct0r). "Most of which if not all were fake." (ReganRampage, a box of about 500 cards). "they where all fake" (themdgenger, an Evolving Skies booster box, recovered by chargeback). "Someone tried to scam me by setting up a 'preorder'" (lamplamp). "all that was inside was a cardsaver" (hero, a Skyridge Crystal Charizard replaced in transit). — [EF Have you ever been scammed?](https://www.elitefourum.com/t/have-you-ever-been-scammed/51953)
- On Japanese non-holo promo fakes (snippet): "I have seem some pretty good van gogh pikachu fakes online and I still haven't figured out how to tell the fakes aside from the white info card." Reply: "Lets see rosettes, front and back." — [EF Really good non-holo Japanese fakes](https://www.elitefourum.com/t/fake-cards-identification-really-good-non-holo-japanese-fakes/47843)
- Fake tells on modern cards (snippet): "Font is off, holo is too reflective, holo pattern is off. Surface matte is also wrong." Also: "The biggest give-away is the wrong fighting type symbol." — [EF How would you tell these are fake?](https://www.elitefourum.com/t/how-would-you-tell-that-these-cards-are-fake/51580.md)
- Photo authentication is hard (2017, older): "I tried comparing your Flying Pikachu to a legitimate copy, but it's reallly hard to tell." (cardcolle). "Those pictures are such poor quality it's hard to tell anything." (chinameowthsunflower). "I know you can't feel a card when you look for them online." (Quuador) — [EF Identifying fake cards from the newer sets](https://www.elitefourum.com/t/identifying-fake-cards-from-the-newer-sets/17741)
- Resealed and weighed product (snippets): Elite Fourum advice says there is no way to confirm that unsealed products have not been weighed. A PokeBeach poster says it is "not even possible to judge the contents of packs by weighing the entire box, especially with variance in packaging". A PokéCommunity buyer was "sure the box had been opened, weighed and then resealed". Further threads: "Am I Buying Scaled Packs?" and "Is this booster box fake or resealed". — [EF Combating weighed packs](https://www.elitefourum.com/t/combating-weighed-packs/13166); [EF Booster packs weighing](https://elitefourum.com/t/booster-packs-weighing-weighed-selling-as-light-heavy/25863/3); [PokeBeach Pack weighing being countered](https://www.pokebeach.com/forums/threads/speculation-pack-weighing-being-countered.127899/); [PokeBeach Is Pack Weighing Not Possible Anymore?](https://pokebeach.com/forums/threads/is-pack-weighing-not-possible-anymore.137178); [PokeBeach Am I Buying Scaled Packs?](https://pokebeach.com/forums/goto/post?id=2807985); [PokéCommunity Help do these boxes look factory sealed](https://www.pokecommunity.com/threads/help-do-these-tcg-boxes-look-factory-sealed.434916); [PokéCommunity Is this booster box fake or resealed](https://www.pokecommunity.com/threads/is-this-booster-box-fake-or-resealed.527899/); [PokéCommunity Team Rocket booster resealed?](https://www.pokecommunity.com/threads/team-rocket-booster-resealed.387320)
- Long-standing guide threads exist: "Is My Pokemon Card a Misprint or Fake? Guide to Fake Cards", "Telling Fake Pokemon Cards", and the PokéCommunity "Official guide: how can you tell if a Pokémon card is fake". — [EF guide](https://www.elitefourum.com/t/is-my-pokemon-card-a-misprint-or-fake-guide-to-fake-cards/13268); [EF Telling fake](https://www.elitefourum.com/t/telling-fake-pokemon-cards/13535.md); [PokéCommunity guide](https://www.pokecommunity.com/threads/the-official-guide-how-can-you-tell-if-a-pokemon-card-is-fake.209428)
- Recurrence: at least 12 distinct threads across Elite Fourum (6), PokeBeach (3), and PokéCommunity (4). This is the most cross-forum pain point in this research.

### Inferences
- AI fit (real but liability-heavy): Ekalight's scanner already matches against official reference art. A side-by-side "compare to reference" view (font, type symbol, set symbol, layout overlay) would help users make the checks forum experts make by hand. It must be presented as an aid, never as "authentic", because rosette and feel checks need macro photos or the physical card. A macro-rosette capture (Ekalight already locks the macro lens) is a plausible differentiator, but it is unproven and would need a validation set of known fakes.
- Closed loop: "Pre-buy check" at shows and online. The user scans a card before buying and gets ID, price, and a reference-comparison checklist. After purchase it is added to the collection with the purchase price, which feeds P&L and return visits. Show-guide vendors could carry a "verified booth" badge earned through community feedback. I found no evidence that Collectr, TCGplayer, PriceCharting, or Rare Candy offer fake-detection aids. The PSA app verifies certs for slabs only.

### Gaps
- No forum evidence on how collectors would trust an AI fake-detector. That is untested.

## 5. Trading and buying or selling between collectors (trust, references, feedback, haves/wants)

### Takeaway
The forum evidence centers on transaction trust: fakes, "delivered but not to you", stolen accounts, fraudulent buyer claims, and fake preorders. It is pervasive in 2025. I found little direct evidence about the mechanics of matching haves and wants.

### Cited Findings
- Buyer-side fraud as experienced by sellers: "Buyer clearly was lying" (cwebfan23, 3 Jan 2025, an "empty" package claim with the seal intact). "he dismissed me and had the audacity to call me a liar" (SleeveNoCardBehind, a dispute over a dented Box Topper). "Gotta look out for the 'item delivered' but not to you scam." (eeveeteam). "Bought a mario pikachu from an ebay account that was stolen." (wooltchi) — [EF Have you ever been scammed?](https://www.elitefourum.com/t/have-you-ever-been-scammed/51953)
- An older Elite Fourum "Scams" thread (2022) exists. — [EF Scams](https://www.elitefourum.com/t/scams/37529/5.md)
- WTB/WTS threads are the mechanism collectors use for haves and wants (e.g., "WTB: Japanese Promos"). — [EF WTB Japanese Promos](https://www.elitefourum.com/t/wtb-japanese-promos/41475.md)
- Recurrence: 2 threads with direct evidence of trust problems in trading. Haves/wants matching evidence is thin (1 WTB thread seen).

### Inferences
- AI fit (low for trust itself, moderate for matching): an LLM could parse free-text WTB/WTS posts into structured wants and haves and match them against collections. This aligns with Ekalight's parked listing-feed concept.
- Closed loop: "Want match". Watchlist and goal-missing cards become a public want list. When another user scans a matching duplicate into their collection, both sides are notified. A completed trade or sale earns mutual reputation, a higher Fame score, and more visible future listings. The risk is that Ekalight then inherits the scam and dispute burden described above, so it should start with matching plus reputation and defer payments and escrow. Rare Candy and TCGplayer handle marketplace trust with their own protections. I found no app-level haves/wants matching among the named tools.

### Gaps
- I could not reach Elite Fourum's trading-reference or feedback system threads. Forum-native reference practices are not evidenced here.

## 6. Organizing physical collections (binders, storage, finding a card)

### Takeaway
Organizing is a recurring discussion topic, with at least 7 PokéCommunity threads plus a PokeBeach thread, and one titled "Organizing cards is stressful". Every scheme in the discussion (by type then HP, by set number, by language then variant then condition) has tradeoffs. Explicit "can't find the card I own" complaints were not found.

### Cited Findings
- PokéCommunity thread titles: "How do you organise your cards", "Organization, protection and storage", "Sorting collections of Pokémon TCG", "Collectors: how do you organize your TCG collection?", "Collections and Organization", "How do you organise your base set and expansions", "Organizing cards is stressful" (403 on fetch, so the content was not read). — [PokéCommunity 421827](https://www.pokecommunity.com/threads/how-do-you-organise-your-cards.421827); [402285](https://www.pokecommunity.com/threads/organization-protection-and-storage.402285); [338241](https://pokecommunity.com/threads/sorting-collections-of-pokemon-tcg.338241); [442646](https://www.pokecommunity.com/threads/collectors-how-do-you-organize-your-tcg-collection.442646/latest); [319680](https://www.pokecommunity.com/threads/collections-and-organization.319680/latest); [459078](https://www.pokecommunity.com/threads/how-do-you-organise-your-base-set-and-expansions.459078/); [403110](https://www.pokecommunity.com/threads/organizing-cards-is-stressful.403110)
- Snippet: "I keep my cards that I collect in a binder that is separated by type; Then I organize them by the number present on the card itself. Within that I organize duplicates by the language they're in" — [PokéCommunity organization thread](https://www.pokecommunity.com/threads/organization-protection-and-storage.402285/post-9791643)
- PokeBeach poster (snippet): "The way i hope to do it is organize all my cards into binders that are separated by generation of card release". The thread also covers D-ring binder sizing per set. — [PokeBeach Help with card binder organization](https://www.pokebeach.com/forums/threads/help-with-card-binder-organization.155140/)
- An Elite Fourum user color-codes the spreadsheet (green = owned, another color = ordered, none = missing) (coil, 25 Dec 2022) — [EF collection progress](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746)

### Inferences
- AI fit (moderate): 9-pocket binder-page scanning plus a "location" field (binder/page/slot) would let a user ask "where is my Umbreon VMAX alt art?" and get "Binder 2, page 14, slot 5". The assistant could also propose a binder layout ("lay out a 151 master set binder with reverse holos next to normals", with page counts for D-ring sizing).
- Closed loop: "Binder mirror". Scanning a binder page saves its layout. Empty pockets for goal sets show the missing cards and their prices, and filling one triggers a re-scan and a satisfying complete-page moment. I did not find binder-location tracking described for Collectr, Pokellector, or TCG Collector, though I did not verify each app's current feature set.

### Gaps
- Thread bodies were not read (403), so the specific frustrations behind "stressful" are unknown.

## 7. What people say about existing apps and tools

### Takeaway
Collectr is the most-mentioned app and draws the most specific complaints: missing Japanese and sealed products, a slow missing-product backlog, and (as of 2023) no manual entry. Pokellector is "not perfect" and its prices skew to played sales. TCG Collector lacks sealed and has Japanese holes. The PSA registry serves graded cards only. Spreadsheets remain the power-user default.

### Cited Findings
- Collectr: "Collectr is missing a lot of Japanese cards." (genchiro, 7 May 2023, [EF value thread](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383)). "no manual entry option" (Versy, 29 Sep 2023, [EF keeping track](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940)). "missing product form backlog is MASSIVE" (justinator, 28 Apr 2024, [EF Collection Tracking Apps](https://www.elitefourum.com/t/collection-tracking-apps/47911))
- Pokellector: "It's not perfect, but it's free and gets the job done." (Schileru, 23 Dec 2022, [EF collection progress](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746)). Prices are "not really representative" because played sales are tracked (DjessyNL, 2023, [EF keeping track](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940))
- TCG Collector: "they don't really do sealed", with Japanese "holes too like collectr" (2024, [EF Collection Tracking Apps](https://www.elitefourum.com/t/collection-tracking-apps/47911)). "it will be going paid eventually" (2023, [EF keeping track](https://www.elitefourum.com/t/keeping-track-of-your-collection/43940))
- pkmn.gg: no Japanese. Dex: "Raw cards only, no graded or sealed support." (2024–2025, [EF Collection Tracking Apps](https://www.elitefourum.com/t/collection-tracking-apps/47911))
- PSA Set Registry: "only really useful for PSA graded cards" (2022, [EF collection progress](https://www.elitefourum.com/t/how-do-you-keep-track-of-collection-progress/38746)). It "shows PSA value prices and auction prices that updates regularly" (2023, [EF value thread](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383))
- Pokedata is liked for spike alerts but is "not as accurate as tcgfish" (2023, same value thread).
- TCGplayer app with Japanese cards: a third-party (non-forum) article claims the scanner often fails on Japanese cards and that Japanese-character search is not possible. This is not forum evidence and is unverified. — [Mindcrate](https://mindcrate.vercel.app/app-track-japanese-pokemon-cards)

### Inferences
- The competitive opening on forums is completeness plus control: Japanese promos, sealed, variants, manual entry and overrides, and flexible goals. Ekalight's gaps (no Japanese in the Scrydex catalog for some games, SEA promos missing, sealed collection-add parked) map directly onto the most-cited Collectr complaints. Closing them matters more to this audience than new AI features.

### Gaps
- No forum mentions of Rare Candy, PriceCharting, or the TCGplayer app turned up in fetched threads. No 2025–2026 forum complaints were found about Collectr's scanner specifically.
