# TCGplayer + PriceCharting user complaints: refresh (2026-11-30)

This updates the 2026-09-09 baseline in `docs/competitor-research-centering-grading-collecting-2026-09-09.md` (Part B §5 for PriceCharting, Part C for TCGplayer). It looks for what is **new or still open since 2026-09-09**.

## Method, sample sizes, limits

- **Sources.** App Store customer-review RSS (`sortBy=mostRecent`, pages 1–9, plus `mostHelpful` pages 1–10), Google Play's newest-first review endpoint (600 newest per app), iTunes Lookup for ratings, apps.apple.com version history (release notes), Play listing pages, and the PriceCharting blog and pricing page. Reddit was not tried; it was blocked in September.
- **The Apple RSS was flaky today.** About 60% of requests came back empty, so pages needed many retries. TCGplayer iOS: pages 1–6 and 8–9 were retrieved, which covers 2026-05-31 to 11-29 with one gap (07-07 to 07-21, before the window). PriceCharting iOS: pages 1–8 cover 2025-09-18 to 2026-11-28 with no gap. Page 10 was empty for both.
- **Reviews in the window (2026-09-09 to 2026-11-30):**

| App | App Store | Google Play | Total in window | ≤3★ in window |
|---|---|---|---|---|
| TCGplayer | 188 | 287 | **475** | **295** |
| PriceCharting | 63 | 105 | **168** | **57** |

  For context, the full pull was 441 iOS + 600 Play reviews for TCGplayer and 454 iOS + 600 Play for PriceCharting.
- **How clusters were counted.** Regex tagging of ≤3★ reviews, then checked by reading all 295 + 57 negative reviews by hand. A review can fall into several clusters. Counts are approximate (±10%). The ranking is solid.
- **Written reviews skew negative compared with star ratings.** Both apps' store ratings are far better than their written-review mix.
- **PriceCharting has only 57 negatives** in the window, so treat its percentages as directional.
- Raw data is in the session scratchpad (`data/all.json`, `data/neg_*.txt`). It is not committed.

---

## 1. Ratings now vs September

| | 2026-09-09 | 2026-11-30 | Change |
|---|---|---|---|
| TCGplayer iOS (id1247645833) | 4.11★ / 14,052, v5.1.0 | **4.32★ / 20,016**, v5.6.0 (11-17) | +5,964 ratings in 12 weeks; +0.21★ |
| TCGplayer Android | 4.48★ / 12,864 | **4.40★ / ~15K** (4.4077) | −0.08★ |
| TCGplayer, written ≤3★ share in the window | iOS 69%, Android 69% | iOS **52%**, Android **69%** | iOS better, Android flat |
| PriceCharting iOS (id6452190948) | 4.83★ / 26,264, v1.33.1 | **4.82★ / 28,218**, v1.35.1 (11-12) | flat |
| PriceCharting Android | 4.6★ / 8.33K, 500K+ | **4.6★ / 9.51K, 1M+ installs** (1.106M) | Installs crossed 1M |
| PriceCharting, written ≤3★ share in the window | n/a | iOS 29%, Play 37% | |

The TCGplayer iOS jump of about 6K ratings and +0.2★ fits a stepped-up in-app rating prompt. One review says "it kept repeatedly popping up for me to rate the app" (App Store, 2026-10-20). It does not fit a quality turnaround: Android written reviews are as negative as in September.

## 2. Changelog and announcements since September

**PriceCharting shipped fast, straight into Ekalight's planned differentiators:**
- **1.34.4 (2026-10-20):**
  - **Deal Sniper** (Premium): a live feed of eBay listings priced below PriceCharting value, with filters and alerts.
  - **Price Check from anywhere**: share a photo to the app; also Siri/Shortcuts, Spotlight, and **Visual Intelligence on iOS 26**.
  - A new **Tools tab** holding the Centering Tool, Custom Sets, Deal Sniper and Lot Value Calculator.
  - One purchase date for a whole batch scan.
  - Horizontal-card scanning.
  - An app about a third smaller.
  - Fix: batch-scanned cards now stay in the chosen folder.
- **1.35.0 / 1.35.1 (2026-11-04 / 11-12):**
  - **Centering Tool in the iOS share sheet**: "Check centering from any image, including eBay listing screenshots."
  - **"A new on-device model finds the card itself, even in a sleeve, toploader or slab."**
- **Blog, November:** **Custom Sets**, meaning user-built shareable checklists with completion %, owned and missing value, and bulk add to collection or wishlist. Free accounts get 1 created set and 2 tracked; paid accounts are unlimited. A follower contest runs to 11-30. ([post](https://blog.pricecharting.com/2026/11/custom-sets-feature-win-1-year.html))
- **Pricing is unchanged:** Collector $6/mo ($59/yr), Legendary $49/mo ([pro page](https://www.pricecharting.com/pricecharting-pro)).
- On Android, the Play build is v1.10.0 (updated 2026-10-20). Whether the share-sheet and centering features exist on Android was not verified.

**TCGplayer** shipped only maintenance releases:
- 5.2.0 (09-17): fixed prices not updating when swiping between cards.
- 5.3.0–5.3.2 (10-05 to 10-08), 5.4.0/5.4.1 (10-22), 5.5.0 (11-04), 5.6.0 (11-17): all "Bug fixes and performance improvements".
- Reviews say **5.6.0 changed the collection UI**:
  - "Removes the standard list view and just adds a bunch of clutter with less functionality… The last few months is only bug fixes" (App Store, 2026-11-23).
  - Another reviewer says the back button breaks from collection to shop.
- No new games after CookieRun (5.1.0, 09-07).
- Seller-blog news is marketplace-side: Australian app users up 50%+ since February (press release, 2026-10-07).
- No paywall or price change. The app is still free.

---

## 3. TCGplayer: complaint clusters (295 ≤3★ reviews, 2026-09-09 to 11-30)

| # | Cluster | Count | % of negatives | vs September |
|---|---|---|---|---|
| 1 | **Scanner: won't detect or lock, very slow** | ~117 mention the scanner; ~57 clearly "won't scan / takes minutes" | 40% mention; ~19% fail-to-detect | **Still #1**; Sept: 42% mention, 16% fail |
| 2 | **White/blank screens, crashes, freezes, taps landing on the wrong tab** | ~100 (34 white/blank; 16 "jumps to scanner or collections tab") | 34% | **Worse** (Sept 22%). Tab-hijack is **NEW** |
| 3 | **Login loop: "stay signed in" ignored, email 2FA every time, no Face ID** | ~84 | 28% | Same pain, **larger share** (Sept: 112 of 750 ≈ 15%) |
| 4 | Marketplace: orders, sellers, Direct, cart and optimizer, PayPal, stolen cards | ~80 | 27% | Flat (Sept 28%) |
| 5 | "It's just the website in a wrapper" | ~53 | 18% | Flat |
| 6 | Support: bot replies, blank help page, ghosted | ~20 | 7% | Up (Sept 2%) |
| 7 | Scanner picks the wrong card or variant (foil, surge foil, full art, 1st Ed missing, "3 scans 3 results") | ~16 | 5% | Flat |
| 8 | Data loss, lost access to scanned collections | ~12 | 4% | Down (Sept 11%; the v5 migration wave has faded) |
| 9 | Collection gaps: can't add graded cards except by scanning, no sort by set #, Excel export, web↔app collection sync, list view removed in 5.6 | ~10 | 3% | **Graded-add and list-view removal are NEW** |
| 10 | Language/game gaps: Chinese Pokémon, JP One Piece scan, Star Wars | ~5 | 2% | Flat |

Also notable: 9 negative reviews **name a competitor that scans better**: Collectr (×3), ManaBox, DeckTradr, CardNexus, PokeCardex, Rare Candy, and the PSA app.

### Quotes

**1. Scanner won't detect**
- "I see yellow square I see blue square trying to detect the card. I change angle and light as well and it doesn't detect it." (App Store, 2026-11-25)
- "takes a minute plus to scan each card" (Google Play, 2026-11-26)
- "the auto scan just keeps scanning the same card over and over again. it insists on vibrating each time it scans which shifts the camera which triggers a rescan" (Google Play, 2026-11-23). **NEW failure mode.**

**2. White screens and tab hijack**
- "selling on the app becomes extremely tedious and impossible when every time I try to input or change a price it opens up the scan tab instead" (Google Play, 2026-11-11)
- "as of Oct 6th the search and options in 'orders' tab now full white screens you" (Google Play, 2026-10-10)
- "keeps redirecting me to the useless collection feature when I'm trying to look up my past orders" (Google Play, 2026-10-13)

**3. Login loop**
- "a year later (11/21/26) still does the same thing" (Google Play, 2026-11-21)
- "No facial recognition which is odd to not have in 2026" (App Store, 2026-09-23)
- "I've received dozens of emails asking me to verify the login in a single day" (Google Play, 2026-11-17)

**5. "Just the website"**
- "Trying to use a single interface for web and app and failing miserably. Scrolling is broken. Login is broken. Font size is broken." (Google Play, 2026-11-17)
- "Some menu sections go to desktop view" (App Store, 2026-10-26)

**7. Wrong variant**
- "always says my cards are normal and they can be surge foils!" (Google Play, 2026-11-25)
- "there isn't an option for a 1st edition printing, I can't change it from unlimited" (Google Play, 2026-11-11)
- "Now if the app scans the wrong version of a card... you cant even scroll to the right one anymore" (Google Play, 2026-11-10). **NEW regression.**

**8. Data loss**
- "every time there's an update to this app they delete your data" (App Store, 2026-10-25)
- "I scanned a few hundred cards and now have no access to them. I'm currently being ghosted by support." (Google Play, 2026-11-25)

**9. Collection gaps**
- "to add graded cards you can only scan the card to add… Not one single time has it worked" (Google Play, 2026-10-27)
- "not being able to add graded cards to my collection basically renders this app useless to me" (Google Play, 2026-11-27)
- "give us charts for purchase history, more metrics, psa 10 values" (App Store, 2026-11-23)

### TCGplayer praise (from 4–5★ reviews in the window)
- It is the price and market reference, and the place to buy ("best app for buying cards", "great price tracking").
- Free with unlimited scans, and no sign-up needed to scan: "way better than Holodex and TCG Card Scanner because you're not limited to a certain amount of scans" (Google Play, 2026-09-11).
- Many collections and lists; condition-aware prices ("tells you how much it's worth when it's damaged").
- One long-time critic edited to 5★ in November: "the scanner is improved, adding things to lists and collections is very easy" (App Store, 2026-11-23). Improvement is uneven, not absent.

### TCGplayer "I wish it had…"
- Graded cards in the collection, added manually, with PSA 10 values.
- Chinese Pokémon cards and prices (×3).
- Dark mode: "light mode in 2026? … it's a flash bang" (Google Play, 2026-11-15).
- Biometric login.
- A watchlist tab.
- A "what I have vs still need" set view like Dittodex.
- Sort a collection by set number, or by mana type.
- Excel export, and export straight to a seller listing without Level-4 status.
- Local currency (CAD).
- A shutter button.
- Higher-res capture.
- A longer name field (24 characters truncates Pokémon names).

---

## 4. PriceCharting: complaint clusters (57 ≤3★ reviews, 2026-09-09 to 11-30)

| # | Cluster | Count | % of negatives | vs September |
|---|---|---|---|---|
| 1 | **Scanner returns the wrong card, or won't scan** | 37 mention the scanner (~19 wrong card, ~7 won't capture or "move closer" loop) | **65%** | Still #1 and dominant |
| 2 | **Price accuracy: other parallels or products in the comps, fake PWCC/Fanatics sales, folder math wrong** | 16 | 28% | Parallel contamination is old; **fake-sale and folder-total complaints are NEW** |
| 3 | **Cross-category scan: sports card comes back as Pokémon ETB, NFL comes back as WWE, wrong sport or player** | 10 | 18% | Was a minor note in September; **now a visible cluster** |
| 4 | **Wrong language: English cards tagged JP, CN or KR, so the price is wrong** | 9 | 16% | In September this was "English→Japanese"; **Korean/Chinese mis-tags are NEW and recurring** |
| 5 | Data loss: folder or collection deleted, cards vanish | 5 | 9% | Still open |
| 6 | Collection management: sort by set #, multi-select delete, big collections time out, per-folder export | 5 | 9% | Still open |
| 7 | Paid but still ads, or subscription not recognized | 4 | 7% | Still open |
| 8 | Database gaps: new or Chinese cards, wrong categories | 2–3 | 4% | Still open |

### Quotes

**1. Scanner**
- "I've scanned 20 cards and it has yet to get one right. bright light, low light, doesn't matter" (Google Play, 2026-11-22)
- "half the time it will flicker between 'hold steady' and 'move camera closer' regardless of camera range" (Google Play, 2026-11-21)
- "i scanned a full art aurorus and it though it was a mew ex" (Google Play, 2026-11-11)

**2. Price accuracy**
- "more than half of the prices listed on my cards were of sales from a different parallel… When you click on the previous eBay sale, it was from a camo parallel." (App Store, 2026-10-10)
- "Fanatics (PWCC) sale prices are currently tainted with fake sales… sales where you cant identify the seller or buyer is inviting manipulation. ebay sales are fine you can track and see the sale." (Google Play, 2026-10-28)
- "one of those folders is worth more than the combination of both folders. the math aint mathing… also why does the paid version still have so many ads?" (App Store, 2026-11-21)

**3. Cross-category scans**
- "I tried to scan bruce lee cards and disney cards and it comes up with pokemon etbs" (App Store, 2026-11-18)
- "opening my book of basketball and baseball cards and getting price matchups for only pokemon cards" (Google Play, 2026-11-21)

**4. Wrong language**
- "App consistently scans cards and values them in the incorrect language. I can't see anyway to fix this or to manually enter the info to correct it" (App Store, **2026-11-22**, on v1.35.1, the release with the "smarter scanner")
- "It keeps registering ALL of my cards as either Chinese or Korean... I'll rescan the card & sometimes it'll go from Chinese/Korean or visa versa, but NEVER to American" (Google Play, 2026-10-29)
- "90% assumes my cards are Japanese so can't get US prices" (Google Play, 2026-10-02)

**5. Data loss**
- "it will delete a whole folder at will! Lost$ and 7 hrs on one folder" (App Store, 2026-10-05)
- "scanned a whole collection. it didn't save. got deleted after a couple of days" (Google Play, 2026-11-02)

**6. Collection management**
- "please add a sort function that has the ability to sort the cards by its set #… select multiple cards… to delete at one time" (Google Play, 2026-10-22)
- "if your collection gets too big… The app will time out and not load" (Google Play, 2026-10-06)

**7. Paid but still ads**
- "half my page is covered with moving ads even on a paid account" (Google Play, 2026-09-25)
- "Paid for 3 subscription and still won't recognize I have a subscription… Constantly tries to show Japanese instead of English. TCG is looking better" (App Store, 2026-11-20)

### PriceCharting praise (90+ positive reviews in the window)
- Free and generous: "doesn't limit your daily scans even with a free account" (Google Play, 2026-11-28).
- Real eBay-sold data, raw and graded side by side: "the most accurate, thorough and up-to-the-second sales data from eBay for raw Sportscards" (App Store, 2026-11-12).
- Breadth: video games, comics, Bandai/Cardass/Action Flipz, sports, and TCGs in one place.
- Folders and a collection value over time, plus a monthly inventory email.
- Responsive owners.
- Users compare it favourably with Card Ladder, Market Movers and Collectr.
- The new grading/centering tool is already praised: "The grading tool is very useful now, so I don't have to spend lots of money just guessing what the grade could be" (App Store, 2026-10-27).
- Several 4★ reviews add "you do have to double check the parallels".

### PriceCharting "I wish it had…"
- Per-folder value and per-folder export (even on paid).
- Duplicate finder.
- Favourites inside the wishlist.
- Multi-set filter, and price low→high sort in search.
- Show cards currently for sale.
- More newer and Chinese cards.
- Report-fix loop for mis-bucketed items: one user's sold Pokémon HeartGold Not-For-Resale DS game sat in the normal listing until he messaged the owner repeatedly.

---

## 5. Buildable opportunities for Ekalight, by cluster

Ekalight status comes from a quick read of `apps/spotlight-rn/src`, project memory, and `docs/free-vs-pro-audit-2026-11-29.md`. **Verify the items marked (?) before acting.**

| Cluster | Opportunity for Ekalight | Ekalight status |
|---|---|---|
| TCG #1: scanner won't lock or is slow | Market a scanner that locks on and keeps working on sleeved, toploader and slab cards, at "TCGplayer prices". Offer a **TCGplayer-collection CSV import** so frustrated TCGplayer collectors can move in with one tap. | Scanner, slab and binder 9-up: **have**. TCGplayer-backed raw price (TCGCSV): **have**. **CSV import: not found in RN src.** This is the gap. |
| TCG #1 sub-bug: auto-rescan loop from vibration | Keep haptics from re-triggering capture; dedupe the same card held in frame. A cheap regression test. | Have a shutter-gated scan plus a tray (?); check the duplicate-capture behaviour. |
| TCG #2/#5: white screens, webview | Native screens are a selling point. No action beyond keeping collection, search and card pages native. | **Have** (native RN). |
| TCG #3: login loop, no Face ID | Long-lived sessions and biometric unlock. Never force a re-login to view your own collection. | Supabase sessions persist. Face ID: not found (?). Memory notes that lost sessions mint duplicate MAUs, so session durability matters for both UX and billing. |
| TCG #7 / PC #1: wrong variant (surge foil, 1st Ed, parallels) | Make printing one tap on the scan result, with "apply to all" in batch. Never hide the alternates. | **Have** candidates[] and a variant-default fix (staging). The bulk "apply printing to all" path needs checking (?). |
| TCG #9: can't add graded cards manually | Manual graded add (company, grade, cert) from search or the card page, plus graded sold comps. | Slab scan and graded comps (PPT/Scrydex): **have**. Manual graded add from search (?). |
| TCG #9: sort by set number, list view | Sort the collection by set and number; keep a dense list view next to the masonry grid. | A "number" sort exists in catalog (?). Collection list density: check. |
| PC #4 / TCG #10: wrong language (EN↔JP/CN/KR) | Language is part of top-1 identity. Keep it right in the model; show the language on the result with a one-tap EN/JP swap. Chinese Pokémon is an unserved request in **both** apps. | EN/JP catalog and EN↔JP link toggle: **have**. Scan-language-mismatch **warning was removed on purpose; don't re-add it**. Chinese/Korean catalog: **not supported**. |
| PC #3: cross-category scans | The lane ("Scanning for") already prevents sports→Pokémon confusion. Worth one marketing line: "never prices your Charizard as a Tom Brady". | **Have** (lane toggle). |
| PC #2: price contamination, fake sales, folder math | **Price provenance**: show the sales behind each price, with verified-only comps and outliers hidden, so users can see a camo-parallel sale isn't counted. Folder and collection totals must add up. | PPT sold-comps verification tiers and listing photos: **built, deployment status per memory unclear**. Recent-sales panel: **have**. |
| PC/TCG data loss | Server-side, owner-scoped persistence plus autosave of scan trays. Market it ("your scans are saved the moment they're captured"). | **Have** (backend source of truth, persisted tray). |
| PC #6: multi-select delete, duplicates, per-folder value and export | Bulk select actions, a duplicates filter, per-collection totals and per-collection CSV export. | Multiple collections and CSV export (export-scope sheet): **have**. Multi-select: a component exists (?). Duplicates filter: unknown. |
| PC #7: paid but still ads | No ads ever. | **Have** (no ads). |
| PriceCharting's new **Centering Tool via share sheet** | A centering check from any image (eBay screenshot, photo roll), tied to card identity: "centering-by-identity" from the September research. **PriceCharting now has the generic version.** | **Not built** (no centering code found in RN src). |
| PriceCharting's new **Deal Sniper** | Ekalight's watchlist deal radar is the same idea. Ship it, since PriceCharting is first to market at $6/mo. | **Built, staging-only**, Pro-gated. |
| PriceCharting's **Custom Sets** (shareable checklists) | Share or follow a set-progress list ("VMAX Charizards", "my Eeveelutions"), which links to Portfolio and social. | Set progress/master set: **have** (staging 11/20). User-defined and shareable sets: **not built**. |
| PriceCharting's **share-sheet price check and Visual Intelligence** | iOS share extension: "price this screenshot or photo" from eBay, Whatnot or Instagram, routed into the same matcher. | **Not built** (no share-intent dependency). Needs a native build. |
| TCG wish: dark mode | Dark theme. | Not found (no `useColorScheme` in src). |
| TCG wish: local currency (CAD) | Display-only currency conversion. | Not built. USD-only is a hard owner rule for JPY ("never show yen"), so confirm before proposing CAD. |

---

## 6. Top 5 opportunities

1. **Import from TCGplayer**, plus a switching message. TCGplayer's written reviews are 62% negative in the window, scanner failure is still #1 (40% mention it), and the iOS 5.6 list-view removal is irritating long-time collectors. Users already name competitors that "scan better". A one-tap import of TCGplayer's collection CSV, with prices that already come from TCGplayer (TCGCSV), lowers the cost of switching. **Not built; this is the clearest gap.**
2. **Ship deal radar before PriceCharting's Deal Sniper becomes the default.** PriceCharting launched an eBay-below-value feed with alerts on 10-20. Ekalight's version is built but staging-only.
3. **Centering and price check from the iOS share sheet.** PriceCharting now accepts eBay screenshots for centering and price lookups. Ekalight's planned edge, centering tied to the card's identity and grade economics, needs a share extension to compete on convenience. This requires a native build.
4. **Language and variant correctness, shown on the result.** Wrong language (EN tagged JP/CN/KR) is PriceCharting's newest recurring failure, even after its "smarter scanner" release. Wrong printing (surge foil, 1st Ed, parallels) persists in both apps. Ekalight has EN/JP plus a variant fix: keep this in eval as a top-1 metric, make the one-tap printing and language swap obvious, and use it in marketing. Chinese Pokémon is an unserved request in both apps but needs catalog work.
5. **Price provenance / "show me the sales".** PriceCharting users caught parallel-contaminated and fake PWCC comps by clicking through. Ekalight's verified-tier sold comps with listing photos answer this directly; confirm they are deployed and make the provenance visible on the card page.

Honourable mentions:
- Manual graded add.
- Sort by set number and a dense list view.
- Face ID and persistent sessions.
- Dark mode.
- Shareable custom sets.

## Sources
- App Store RSS: `https://itunes.apple.com/us/rss/customerreviews/page=N/id={1247645833|6452190948}/sortBy=mostRecent/json`
- iTunes Lookup: `https://itunes.apple.com/lookup?id={id}&country=us`
- Version history: https://apps.apple.com/us/app/id1247645833 , https://apps.apple.com/us/app/id6452190948
- Play listings: https://play.google.com/store/apps/details?id=com.tcgplayer.tcgplayer , https://play.google.com/store/apps/details?id=com.vgpc.pricecharting
- PriceCharting blog (Custom Sets): https://blog.pricecharting.com/2026/11/custom-sets-feature-win-1-year.html ; pricing: https://www.pricecharting.com/pricecharting-pro
- TCGplayer seller blog / press: https://seller.tcgplayer.com/blog/important-update-to-the-tcgplayer-mobile-app , https://seller.tcgplayer.com/press-center/-to-the-u.s.-trading-card-game-marketplace
