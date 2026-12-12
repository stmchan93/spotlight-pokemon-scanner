# Card-show platforms: Treasure and the field (research, 2026-12-05)

Internal research. Question: should Ekalight position as "the operating system for card shows", and where does it stand against Treasure, the incumbent organizer platform Spotlight Card Show already runs on? This builds on what was already known locally (see `docs/treasure-scan-api-meeting-prep-2026-09-12.md` and memory `project_partner_scan_api_treasure.md`: Treasure Hunt guides, hunting window, Card Requests, DeckTradr/CSV listing, Verified receipts, the partner scan API on staging). This doc does not repeat those facts. It covers what is public as of today.

## Plain-English summary

**What Treasure is now.** Treasure (Treasure LLC, New York, ontreasure.com) started as a ticketing and vendor-table tool for card shows and conventions. In 15 months it has grown into a full show stack plus a collector app. There is one mobile app, **Treasure Events** (iOS + Android). On sign-in you pick host, attendee or vendor mode. "Treasure Hunt" is the attendee and vendor product inside it, not a separate store listing.

- **Organizers get:**
  - ticket and table sales, embeddable on their own site
  - vendor applications with approve, waitlist and password-gated registration
  - a vendor CRM across shows
  - to-scale venue maps with an AI map builder, vendor logos on tables, and booth self-select at checkout
  - QR check-in for attendees and vendors, plus Stripe Terminal walk-up sales
  - an inbox, scheduled email/SMS blasts, Meta Pixel and buyer-source analytics, event-over-event analytics
  - vendor "stories", social-graphic templates, and branded banners and signage they sell
- **Collectors and vendors got a large drop on 2026-11-20:**
  - card search with market price, and which vendors have the card
  - set tracking with "one-tap wishlist the missing cards"
  - price movers
  - per-card inventory with grade, cert number and cost basis
  - **phone card scanning, sports included**
  - CSV import and bulk list/delist
  - portfolio value, a shareable collection
  - two-party-confirmed trades, sales that auto-decrement inventory, receipts
  - in-app table booking from the map
  - Their "coming soon" list: offline scanning and "improved card scanning".
- **Their 2026-12-04 app release note says "Improved card scanning".** Scanning has shipped, and "including sports cards" means it is not Ekalight's partner API, which has no sports. They either built it themselves or bought it elsewhere, possibly CardSight, which they had tried before. **Treat Treasure as having moved from partner prospect to direct competitor for the attendee/collector app**, unless the owner knows otherwise from the relationship.

**What Treasure charges.** Hosts pay nothing per ticket or table; **buyers pay a service fee on top**. Plans, from the pricing page as fetched today:

- **Basic:** free, 4% + $0.50 service fee, payout on event day.
- **Starter:** $10/mo, 3.5% + $0.30, weekly payouts.
- **Pro:** $35/mo, 3%, weekly payouts.
- **All plans:** card/ACH processing of 2.9% + $0.30 is added to the buyer's total.
- **Example, $10 ticket:** buyer fees are about $1.20 on Basic and about $0.90 on Pro.
- **Example, $100 table:** the vendor pays about $107.40 on Basic and about $106.20 on Pro.
- **Caveat:** local notes say "$0.61 on a $10 ticket", which looks like processing alone. Check against a real Spotlight Card Show order export.
- **Other revenue:** Stripe Terminal rental is free on paid plans. They earn extra from banners and signage (paid plans get 10-15% off).
- **For attendees and vendors**, the app and collection tools are free. No vendor subscription is visible.

**How big is Treasure.** It is small and early, but it ships fast.

- **App ratings:** iOS has 17 ratings (4.88), v4.6.0, updated 2026-12-04. Android shows roughly 500+ installs on third-party trackers.
- **Funding:** one data-aggregator line says $130k pre-seed (Aug 2025), 11-50 staff.
- **Release cadence:** a monthly "Feature Spotlight" post since Aug 2025.
- **Customers:** the home page shows about 10 show logos (DFW, Sports Wax, Northeast Sports Card Expo, Collector Expo, NJ TCG, Vancity, 703 and others). It publishes no counts of shows, tickets or GMV.
- **Reviews:**
  - Host reviews praise support speed and vendor management.
  - The one attendee complaint (Aug 2026) is that Card Requests fail with a re-login loop.
  - One attendee review praises "hunt for your cards before the show and lock in those deals."

**The rest of the field is fragmented and thin.**

- **Organizer back-office:**
  - ShowUp: free for organizers, about 5% vendor-paid fee per G2.
  - Seen Markets: vendor portal plus digital show guide.
  - Eventeny: 3% on tickets, a 5% vendor-side fee seen on some listings, plans from about $60/mo per a third party.
  - Generic tools: Eventbrite (3.7% + $1.79 + 2.9% processing), Ticket Tailor (about £0.60/ticket flat + your own Stripe), and plenty of Jotform and Google Sites.
- **Show finders:** Treasure Hunter (treasurehunter.show, an unrelated company despite the name, "5,000+ collectors weekly"), Hobby Box ("24,000+" users, 18 iOS ratings), CardShow (5Line, Oct 2026, 0 ratings), CardScout (Canada), Card Shop Finder, Cardiem.
- **At-show matching:**
  - Card Catcher: attendee "PINGs" every vendor at the show; vendors upload a CSV; 1 rating.
  - Cardiem: local singles search across "4,000+ shops & vendors"; 4 ratings.
  - CardShow: want-list vs vendor categories, explicitly no payments or holds.
- **Vendor point of sale:** DeckTradr (1,455 ratings, 4.88, AI scanner "0.2 s", buy %s, the de facto TCG vendor POS that Treasure imports from), CardShow Pro, HobbyPay (inside Hobby Box), CollX and others. **None of the at-show apps has meaningful traction.** Collectors' scanner/collection apps (Collectr 71.6k ratings, CollX 51.8k, Ludex, HoloDex) dwarf all show apps, but none of them does shows.

**Where the gaps are, meaning things nobody does well today:**

1. **Trusted, show-aware pricing at the table.** Treasure shows an unnamed "market price". DeckTradr shows market price to the vendor only. Nobody gives both sides the same number at the table, with recent sold comps and graded prices per printing, plus a vendor-set buy %, in a hand-off that lands in the attendee's collection.
2. **Stolen-slab checks at the point of sale.** On 2026-10-13 PSA reported about $963k of graded cards stolen from a FedEx truck. Separate reporting puts it at 6,451 cards, with the FBI involved. PSA deactivated the certs and notified "marketplace partners"; the article does not say shows or dealers were told. Registries exist (CTCA's GTCR, Kapture, Tiffany Cards), but none of them is wired into a show-floor scan. A slab scan that reads the cert and flags "reported stolen / deactivated cert" before money changes hands is unclaimed, and it is something organizers can sell as a safety feature.
3. **Inventory that vendors don't have to type.** Treasure, Card Catcher and Cardiem all depend on CSV uploads or one-by-one listing. Treasure's new scanner may close this. Binder/page scan (9 cards per photo) and "inventory built as a by-product of buying" are still unclaimed.
4. **Exact-printing accuracy across TCGs, JP included.** Treasure's scanner is new, generic and sports-first-compatible. Nobody publishes accuracy numbers. Ekalight's measured top-1 on real photos is a differentiator only if it is shown side by side.
5. **Real in-person sold prices.** Treasure now records two-party-confirmed sales and trades, the dataset local notes already identified as the prize. Nobody publishes show-floor comps yet. Whoever aggregates it first owns a price nobody else has.
6. **Cross-show identity.** Every organizer tool is per-event. The collector's collection, want list and reputation don't follow them from show to show except inside Treasure, which now has them.

**Partner vs compete (my take).**

- **Don't try to be "the operating system for card shows" against Treasure on organizer back-office.** Ticketing, table sales, maps, check-in and CRM are what Treasure is good at, are close to free for hosts, and Spotlight Card Show itself runs on them. Rebuilding that is months of work for a commodity, and the fee math gives no reason to switch (already concluded locally).
- **On the collector/attendee app, Treasure is now a direct competitor.** Ekalight has a credible edge: pricing depth (solds, graded per printing, TCGCSV), scanner accuracy on TCG/JP, and the collection/social layer. Treasure has the edge on distribution (every attendee buys a ticket inside its app) and two-sided show data.
- **Partner where Ekalight is strictly better and Treasure has no reason to build:**
  1. Pricing/comps depth as a licensed widget or deep link. This is constrained by Scrydex/PPT redistribution terms, so it would likely be TCGCSV-only.
  2. The stolen-slab/cert check at vendor check-in and at the table.
  3. A "Powered by Ekalight" deep link from Treasure's card pages to the full card page.
  - The ask stays the same: their verified transaction data.
- **Compete where the moat is ours:**
  1. Vendor buy station: buy %, offer, send-to-seller hand-off into the attendee's collection.
  2. Exact-printing scanner, including binder pages.
  3. Show-floor comps once there is any data source.
  4. The attendee show guide for Ekalight's own shows (booth posts, map, feed), which already exists.
- **Concretely:** position as "the collector's and vendor's pricing + scanner app that works at every show", not as the organizer's OS. Win shows that don't run on Treasure by being the free attendee guide for them; the long tail runs on Jotform, Ticket Tailor and Eventbrite and has no attendee app at all.
- **Ask Treasure directly** whether the scanner is in-house, and whether they still want identity or pricing from us. The answer decides whether this is co-opetition or straight competition.

## Evidence table

| # | Fact | Source | Date |
|---|---|---|---|
| 1 | Treasure pricing: Basic free, 4% + $0.50 buyer fee, event-day payout; Starter $10/mo, 3.5% + $0.30; Pro $35/mo, 3%; plus 2.9% + $0.30 processing to buyer; "Hosts pay no per-ticket or per-table fee"; hosts may absorb fees | https://www.ontreasure.com/pricing | fetched 2026-12-05 (page undated) |
| 2 | Home page: directory "always free", ticket + table sales, AI venue-map builder, vendor mgmt, analytics, mobile app (scan tickets, check in vendors, sell in person) "included with all plans"; ~10 show logos; no traction numbers | https://www.ontreasure.com/home | fetched 2026-12-05 |
| 3 | Fall 2026 release: card search + market price without an account, vendors-with-card search, card requests, set tracking + one-tap wishlist, price movers, in-app ticket purchase (promo codes, add-ons, Treasure Credits), per-card inventory (grade, cert #, cost), **phone scanning incl. sports**, CSV import, bulk list/delist, portfolio, share collection, two-party-confirmed trades, sales auto-update inventory, receipts, in-app table applications + booth pick on map + AutoPay, QR check-in; hosts: auto booth numbering, rebooking/early access/purchase limits, partial table refunds, Terminal check-ins, Meta Pixel, buyer-source analytics; "coming soon": discussion threads, faster trading, improved scanning, offline scanning | https://www.ontreasure.com/blog/fall-2026 | 2026-11-20 |
| 4 | iOS app "Treasure Events" (Treasure LLC, id 6670620747): host/attendee/vendor modes; 4.88 from 17 ratings; v4.6.0; release note "Improved card scanning" | iTunes lookup API https://itunes.apple.com/lookup?id=6670620747 | first release 2024-10-03; current 2026-12-04 |
| 5 | Android package com.ontreasure.treasureforhosts; ~500+ installs (AppBrain), ~163 installs / 3.61 (AppGoblin, older snapshot). Play Store page did not return readable content to automated fetch | https://www.appbrain.com/dev/Treasure+Events/ ; https://appgoblin.info/apps/com.ontreasure.treasureforhosts | third-party snapshots, 2025-2026 |
| 6 | Funding: $130k pre-seed, New York, 11-50 employees (aggregator; lead investor paywalled; unverified) | https://fundediq.co/treasure-ontreasure-com-funding/ | round dated 2025-08-16 |
| 7 | Aug 2025: interactive to-scale venue mapping + Treasure mobile app (check-in, live sales) | https://www.ontreasure.com/blog/august-2025 | 2025-09-03 |
| 8 | Sep 2025: embedded registration on organizer's site; self-service partial/full refunds with fee breakdown | https://www.ontreasure.com/blog/september-2025 | 2025-10-03 |
| 9 | Oct 2025: Vendor CRM; banners/signage product line (Showcase Kit) | https://www.ontreasure.com/blog/october-2025 | 2025-11-04 |
| 10 | Nov 2025: vendor spotlight social graphics; embeddable public map; password-protected vendor registration | https://www.ontreasure.com/blog/november-2025 | 2025-12-04 |
| 11 | Dec 2025: Stripe POS Terminal in app ("free to rent for users on a paid plan"); notification controls | https://www.ontreasure.com/blog/december-2025 | 2026-01-02 |
| 12 | Jan 2026: in-app messaging inbox, scheduled/filtered message blasts, vendor logos on map tables | https://www.ontreasure.com/blog/january-2026 | 2026-02-05 |
| 13 | Mar 2026: Vendor Event Stories (IG-style, on event page), duplicate-event control, event-over-event analytics | https://www.ontreasure.com/blog/march-2026 | 2026-04-03 |
| 14 | Treasure's own competitor comparisons name ShowUp, Seen Markets, Swapcard, Zinifly, ShowEngine, Tentposts, Vendor Space (self-published, Treasure ranks itself first; no fee figures) | https://www.ontreasure.com/discover/best-card-show-management-software ; https://www.ontreasure.com/discover/best-vendor-management-platforms-collectible-events | 2026-09-02 |
| 15 | ShowUp: free organizer use, 5% platform fee paid by vendor at checkout (G2; not official) | https://www.g2.com/products/showup/pricing | G2 updated 2026-02-03 |
| 16 | Eventbrite US: 3.7% + $1.79 per paid ticket + 2.9% processing (third-party consensus; Eventbrite says fees vary) | https://checkoutpage.com/blog/eventbrite-fees ; https://www.tickpick.com/blog/organizer/eventbrite-2026-fee-changes | 2026 |
| 17 | Ticket Tailor: ~£0.60/ticket pay-as-you-go, from £0.22 prepaid; bring your own Stripe/PayPal/Square | https://www.tickettailor.com/pricing | fetched 2026-12-05 via search |
| 18 | Eventeny: 3% on tickets; 5% vendor-side fee + processing seen on listings; $25 application fee on some; plans ~$60/mo (third party) | https://www.ticketfairy.com/compare/event-management/eventeny-alternatives ; eventeny vendor listings | 2026 |
| 19 | Treasure Hunter (treasurehunter.show, Ad Astra Archives LLC): free show listings, "searched by 5,000+ collectors weekly", unrelated to Treasure | https://www.treasurehunter.show/guides/list-your-show | fetched 2026-12-05 |
| 20 | Hobby Box: show finder, "+24,000 HobbyBox Collectors and Vendors", HobbyPay deal log + CC acceptance; 4.28 from 18 iOS ratings | iTunes lookup id 6484271196 | updated 2026-12-01 |
| 21 | Card Catcher: attendee PINGs all vendors at a show, vendors upload CSV, answer from Apple Watch; free; 1 iOS rating | iTunes id 6758567640 ; https://cardcatcher.app/ | released 2026-02-10 |
| 22 | Cardiem: local singles search "across 4,000+ shops & vendors", events, deck builder; 4 ratings | iTunes id 6759199750 | released 2026-04-07 |
| 23 | CardShow (5Line Ventures): show finder + want list + "Matches for You" vs vendor categories; "does not process payments, reserve items…"; 0 ratings | iTunes id 6758740902 | released 2026-10-08 |
| 24 | CardShow Pro: vendor inventory/sales/trades/P&L, "Table Mode", label scan; 2 ratings | iTunes id 6774425130 | 2026-07-01 |
| 25 | DeckTradr: TCG vendor POS, AI scanner "as little as 0.2 seconds", buy %s, events, P/L; 4.88 from 1,455 ratings | iTunes id 6748241256 | updated 2026-11-27 |
| 26 | Collector-app scale for contrast: Collectr 71,645 ratings; CollX 51,770; Ludex 28,509; HoloDex 26,362 | iTunes search API | 2026-12-05 |
| 27 | PSA FedEx theft: ~$963k (Santa Ana PD), reported by PSA 2026-10-13; PSA "deactivated the certificates" and notified "marketplace partners" (shows/dealers not mentioned) | https://icv2.com/articles/news/view/63667/ | 2026-10 |
| 28 | 6,451 stolen PSA cards, FBI investigating (headline; site returned 403 to fetch) | https://www.sportscollectorsdaily.com/fbi-now-investigating-theft-of-6451-psa-graded-cards-from-fedex-truck/ | 2026-10/11 |
| 29 | CTCA stolen-graded-card registry (Global Trading Card Registry, free "Trust Checks" by cert); Kapture alerts; Tiffany Cards database | search summary of sportscollectorsdaily.com (2026-06-03) + CTCA one-pager | 2026-06 |

## Quotes

- Treasure pricing page: "Hosts pay no per-ticket or per-table fee."
- Treasure fall-2026 post: "anyone can search for cards and check prices on Treasure without creating an account."
- Treasure fall-2026 post: "Scan cards with your phone" (adds cards by camera, "including sports cards").
- Treasure fall-2026 post: "record trades directly in Treasure, with both parties confirming the exchange before their collections are updated."
- Treasure fall-2026 post: "Automatically update inventory when a card sells."
- Treasure Events iOS release notes, v4.6.0 (2026-12-04): "Improved card scanning."
- iOS review, 5 stars, 2026-08-25: "see vendor location and inventory. Hunt for your cards before the show and lock in those deals!"
- iOS review, 3 stars, 2026-08-22 ("Can't Request Cards"): "every time I try to request a card for vendors to see, it won't let me and states I need to log in again."
- iOS review, 5 stars, 2025-02-17 (host): "the team was extremely responsive and helpful… No other events platform compares."
- iOS review, 5 stars, 2025-09-16 (host): "Vendor management has been seamless."
- Card Catcher listing: "Send a 'PING' to all vendors using Card Catcher at the show."
- CardShow listing: "CardShow does not process payments, reserve items, guarantee availability, or mediate transactions."
- DeckTradr listing: "The world's first point-of-sale system built for TCG vendors."
- icv2 on the PSA theft: PSA "deactivated the certificates for the stolen items" and "notified marketplace partners."

## Gaps in this research

- **Reddit, Facebook groups, Instagram and Discord were not searchable here.** No organizer or vendor complaints about Treasure surfaced outside App Store reviews. Sentiment is therefore thin: 8 iOS reviews.
- **The Google Play listing** returned no readable content. Install counts come only from third-party trackers and conflict.
- **sportscollectorsdaily.com returned 403.** The 6,451-card figure and the CTCA registry details come from search snippets, not the article text.
- **Treasure:**
  - No public count of shows, organizers, tickets or GMV. Funding is a single unverified aggregator line.
  - Which price source it uses (it shows "market" and graded prices but doesn't name sources) and who supplies its scanner are both unknown. Ask them.
  - The yearly plan price is not shown. Whether the vendor table service fee equals the ticket fee is inferred from the pricing page's $100-table example.
  - The "Treasure Hunt" name no longer appears on the public site or blog. The product now ships as features inside Treasure Events.
- **Competitors:**
  - Seen Markets, ShowEngine, Tentposts and Vendor Space pricing were not checked.
  - ShowUp and Eventeny fees come from third parties.
  - Cardiem's site returned no content.
- **Sizing:** no market-size data (number of US card shows per year) was gathered.
