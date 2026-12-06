# Home / Profile tab refactor — plan (2026-12-02)

Status: PLANNED, not built. Ships AFTER 1.3.5 (owner decision), behind a switch, likely with 1.3.6.

Figma (file XRUD89H31ESUrvf9fGMtjW):
- Home → Overview `6977:7996` · Home → Social `6977:9085` · Home → Events `6977:9566` · Profile `6977:2159`
  (all four frames are layer-named "SEARCH"/"HOME"; the selected tab is what matters).

## In plain English

The app goes from five bottom tabs to four:

| Today | New |
|---|---|
| HOME (your collection) · SEARCH · SCAN · WATCHLIST · SOCIAL | **HOME · SCAN · CHAT · PROFILE** |

- **HOME** becomes the "what's happening" page: a search pill + bell on top, then three tabs —
  **Overview** (your collection value + chart, trending cards, sealed, upcoming shows),
  **Social** (the feed, posts and news mixed), **Events** (the show list).
- **SCAN** is unchanged.
- **CHAT** is Ask Ekalight (the AI assistant). DMs move into Settings for now (nobody uses them).
- **PROFILE** is today's Home, re-tabbed: **Collection · Post · Master Set · Events**. Your watchlist
  becomes a chip inside Collection; your posts and your saved shows get their own tabs.
- **Search** is no longer a tab: tapping the Home search pill opens today's Search screen, with
  Collectors added as a result section.
- **Guests** see only the Scanner and Home → Events. Everything else asks them to sign in.

Most screens already exist; the big, risky part is the navigation change (tab bar, links, guest rules,
swipe pager). That is why it is built behind a switch and checked in the simulator before release.

## Owner decisions (2026-12-02)

| # | Decision |
|---|---|
| Tabs | Bottom bar HOME · SCAN · CHAT · PROFILE. Collection + Watchlist live in PROFILE. CHAT = Ask Ekalight. |
| Timing | After 1.3.5; build on main behind a switch. |
| Overview | Drop the trending-tile count icon. Condition line = the price's condition (NM raw / grade for slabs). Collection card follows the selected collection; ↗ opens Profile → Collection. VIEW ALL → Search results. Ignore the empty 4th tab slot. |
| Social | Everyone's posts with Follow/Following, news mixed in (see mixing rule). Floating **+** button on Social to post. NEWS and YOUR POSTS tabs removed (your posts → Profile → Post). Post body 14pt everywhere; reactions on every news row. |
| Mixing rule | Posts lead (newest first, followed people slightly boosted, not limited to today); **1 news story after every 3 posts**; never 2 news in a row while posts remain; then news only; a story appears once. Ratio is one setting. |
| Events (Home) | Filter chips dropped entirely (location/date/saved/past). New "ON SALE <date>" tag from a new ticket on-sale date; hidden when empty. |
| Search pill | Opens today's Search screen + a Collectors results section. |
| Bell | Keeps unread badge → Notifications. |
| Old links | `/social`, `/events`, `/wishlist`, `/?tab=` redirect to the new tabs. |
| Guests | Scanner + Home → Events only. |
| Profile toolbar | Hamburger (left) → Settings; bell (right) → Notifications. Chat pill removed. DMs reachable from Settings for now. |
| Watchlist chip | Shows your real watchlist (unowned) cards in the same grid; tap → card page (edit/remove there). Deal Radar keeps working via notifications. |
| Market Analytics | Hidden in the new layout (no entry point), code kept intact; its final home is decided later. |
| Sealed count | Overview: total sealed products across all games. Wherever results are filtered (search/filters), the number is the count of matching sealed results (e.g. a filter that returns 100 sealed shows "100"). |
| Search pill | Yellow→purple gradient border (same gradient as the AI glyph). |
| Profile → Events | The shows you've saved. (Save button moves to the event page, since Home's chips are gone.) |
| Profile → Post | Your posts including reposts. |
| Public profiles | Match the new layout: Collection · Post · Master Set · Events. No For Sale tab. |
| Label | "MASTER SET" (two words; Figma's "MASTERSET" is a typo). |
| Edit profile | Small edit icon on the avatar (Facebook-style); tap avatar still edits. |

## Phases

Each phase lands on main behind the `new_tab_layout` switch (off = today's app), passes tests, and gets a
staging OTA + simulator click-through. Native changes: none expected (all JS), so OTA-able on 1.3.5+.

1. **Shell (L, riskiest).** New tab bar + pager order HOME · SCAN · CHAT · PROFILE behind the switch;
   avatar tab icon; CHAT → assistant; route redirects for old links; guest gating (Scanner + Home →
   Events only). Maestro flows for every tab, guest and signed-in, before any OTA.
2. **Home shell + Overview (M).** Header (gradient search pill + bell, new AI-gradient token), Home top
   tabs; Overview = framed collection card (existing balance/chart), Trending Cards (+ condition line),
   Sealed (+ total), Upcoming Shows rail. Backend: sealed total; condition/grade on hot cards.
3. **Home → Social (S–M).** Move the feed under Home; floating + composer; posts-lead mixing rule in
   `for-you-feed.ts` (replaces pure time order); remove NEWS / YOUR POSTS tabs.
4. **Home → Events (S).** Move the list; drop chips; "ON SALE" tag. Backend: `ticketsOnSaleAt` in the
   events data + serializer + client parser.
5. **Profile (M–L).** Tabs Collection · Post · Master Set · Events; toolbar hamburger + bell; Watchlist
   chip backed by the real watchlist; Post tab (your posts + reposts); Events tab (saved shows) + save
   button on the event page; avatar edit icon. Saved events move from phone-only storage to the account
   (new Supabase table or backend endpoint) so they sync and can show on public profiles.
6. **Public profile parity (M).** Same four tabs; drop For Sale and the separate Watchlist tab.
7. **Cleanup.** DMs entry in Settings; Market Analytics hidden (code kept); design-map.json entries for the
   four nodes; delete dead screens/routes once the switch is on for everyone.

Release: flip the switch on staging → owner test → ship in 1.3.6 (or an OTA on 1.3.5) → flip in prod.

## Open items

- **Market Analytics' final home** — hidden for now (code kept); decide later.
- **Saved events sync** — planned as account-synced; confirm when Phase 5 starts.

## Appendix: where things live today

- Tab bar / pager: `apps/spotlight-rn/src/components/tab-pager/app-tab-bar.tsx:62-68` (labels),
  `src/lib/tab-pager.ts:16` (order, guest gating ~:25), `src/app/(tabs)/_layout.tsx`.
- Home today = `PortfolioScreen` (`src/features/portfolio/screens/portfolio-screen.tsx`; tabs :146-163,
  header :1482-1569, balance/chart :1621-1648; Settings menu :1330; avatar edit :1563).
- Header bubbles: `src/components/home-header.tsx` (social kind :18-45, :297-390).
- Social: `src/features/social/screens/feed-screen.tsx` (tabs :96-104, `includeNews=false` :235-236,
  EventsPage :814); mixing `src/features/social/for-you-feed.ts`; your posts
  `src/features/social/screens/your-posts-page.tsx`.
- Events: `src/features/events/screens/events-screen.tsx` (chips :139-146), row
  `components/event-list-card.tsx`, saved store `events/saved-events-store.ts` (AsyncStorage);
  `/events` redirect `src/app/(tabs)/events.tsx`; data `packages/api-client/src/spotlight/spotlight-events.ts`,
  `backend/data/spotlight_events.json`.
- Search landing (trending/sealed/shows sections): `src/features/catalog/screens/search-screen.tsx`
  (:321-340, :699-810); hot cards `/api/v1/market/hot` (`backend/server.py` ~:30235), `HotCard` type
  `packages/api-client/src/spotlight/types.ts:1866`.
- Collection chips: `src/features/portfolio/components/collection-filter-chip-row.tsx` ("Watched" =
  owned favorites today); watchlist store `src/features/wishlist/watchlist-store.ts`.
- Public profile: `src/features/profile/screens/public-profile-screen.tsx` (tabs :78-83).
- Design-system pieces to reuse: `PageTabs` (underline), `GlassButtonGroup`/`GlassNavBubble`,
  `SearchEntryPill`/`SearchField` (needs an AI-gradient border variant), `InventoryCardTile`,
  `EventListCard` (needs an outline tag), `FilterChipRow`, `PostCard`, `StateCard`.
