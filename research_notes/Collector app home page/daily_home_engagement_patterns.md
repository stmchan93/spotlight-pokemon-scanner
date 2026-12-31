# Daily Home Engagement Patterns (applied to a hobby/collectibles app)

Research date: 2026-12-10. About 19 tool calls. Primary sources were favored. Several company pages (Strava design Medium, Robinhood support) returned 403/404, so some claims below rest on press coverage. Each section separates evidence (Cited Findings) from opinion and application (Inferences).

## 1. Personalized daily digests and "Today" modules (Robinhood, Coinbase, Apple Stocks, Strava, Duolingo, Spotify, Letterboxd): what makes them work?

### Takeaway
The best-documented daily-return engine is Duolingo. Its growth came from retention mechanics, mainly streaks, leaderboards and notifications, not from generic gamification. Its biggest wins came from lowering the bar for a "day counted," not from adding rewards. Finance and media apps (Robinhood, Coinbase, Spotify) tie their home screens to "your stuff" (news on holdings, movers in your portfolio, familiar items first). None of them has published retention numbers for those home modules.

### Cited Findings
**Duolingo (strongest public data)**
- Duolingo grew DAU 4.5x over four years. The main lever was CURR (Current User Retention Rate), which rose 21% over four years, equal to cutting daily churn of the best users by over 40%. In Duolingo's growth model, CURR had about 5x the DAU impact of the next-best lever. — [Lenny's Newsletter, Jorge Mazal, "How Duolingo reignited user growth"](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)
- An early generic gamification push was "completely neutral," with no retention change. A free-premium referral offer added only 3% new users. — [Lenny's / Mazal](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)
- Leaderboards raised overall learning time 17% and tripled highly engaged learners (1+ hr/day, 5 days/week). — [Lenny's / Mazal](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)
- The share of DAU with a 7+ day streak rose almost 3x, to more than half of DAU. Push notification work was "dozens of small- and medium-size wins" with no single headline number. — [Lenny's / Mazal](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)
- Separating the streak (one lesson per day) from the daily XP goal gave +3.3% Day-14 retention, +1% DAU and +19% new learners on a streak. The team concluded that "lowering barriers to a daily habit matters more than how much someone learns each day." Learners who reached a 7-day streak were 2.4x more likely to return the next day (correlational). There was a trade-off: fewer learners hit their daily goals. — [Duolingo Blog, "Improving the streak" (Nov 2020)](https://blog.duolingo.com/improving-the-streak)
- Duolingo has run more than 600 streak experiments. Two examples: changing the copy "continue" to "commit to my goal" significantly increased retention, and letting users choose their own streak goal (opt-in commitment) increased retention. Retention is most fragile in the first 7 days. No numbers were published on the public page. — [Lenny's Podcast, Jackson Shuttleworth, "Behind the product: Duolingo streaks"](https://www.lennysnewsletter.com/p/behind-the-product-duolingo-streaks)

**Robinhood**
- Robinhood's 2015 home screen used swipeable cards: biggest gainers and losers, breaking news, and order, transfer and dividend updates. — [Robinhood newsroom, "Let's get personal" (2015)](https://robinhood.com/newsroom/lets-get-personal)
- The 2019 newsfeed rebuild surfaced stories about stocks in the user's portfolio and watchlist (WSJ, Reuters). — [Robinhood newsroom (Oct 2019)](https://robinhood.com/us/en/newsroom/catch-up-on-the-days-biggest-stories-wherever-you-are/); [TechCrunch](https://techcrunch.com/2019/10/03/stock-trading-app-robinhood-revamps-its-newsfeed-with-the-wall-street-journal-and-ad-free-videos)
- In Dec 2025 Robinhood announced portfolio-level "Digests" (Robinhood Cortex AI): personalized insights tailored to holdings. This was found via search snippet only. — [Robinhood newsroom](https://robinhood.com/newsroom/robinhood-presents-yes-no-event/)

**Coinbase**
- The 2019 redesign split a refreshed Home screen from an updated Portfolio tab, which got its own interactive chart, returns tracking and cost-basis comparison, plus expanded market insights. — [Coinbase blog via search result](https://clademoore.blogspot.com/2019/12/helping-you-manage-grow-and-stay.html) (secondary mirror; the original Coinbase post was not retrieved)

**Spotify**
- The 2020 Home refresh put familiar items on top and recommendations below, for users with 30+ days of history. The engagement expectation came from TechCrunch's framing, not from published Spotify data. — [TechCrunch](https://techcrunch.com/?p=1956169)
- 2022 added separate Music and Podcasts feeds to Home. — [TechCrunch (Aug 2022)](https://techcrunch.com/2022/08/09/spotify-updates-home-screen-with-new-personalized-discovery-feeds-music-podcasts). The 2023 vertical preview feed was justified by unpublished data showing users dive in after a "taste." — [Spotify newsroom tag](https://newsroom.spotify.com/tag/new-home-feed/)

**Strava**
- In 2017 Strava made its feed non-chronological, because people "weren't seeing a lot of their friends' workouts," and added non-workout Posts. Users petitioned against the "jumbled" feed, and Strava restored a chronological option in 2020. — [road.cc](https://road.cc/content/news/230829-strava-makes-activity-feed-non-chronological-and-launches-blog-posts-all-users); [TidBITS (Mar 2020)](https://tidbits.com/2020/03/06/strava-finally-listens-to-its-users-brings-back-chronological-feed/)
- Third-party (Apptopia via Alchemer, ~2021): Strava 30-day retention was 16% on iOS and 8% on Android. This is dated and not first-party. — [Alchemer](https://www.alchemer.com/resources/blog/tough-love-tuesday-stravas-missed-opportunity-to-drive-mobile-app-retention-and-gain-actionable-product-feedback/)

**Letterboxd** (qualitative only)
- The "diary" framing and posters as the core visual mean friends' recent logs act as a curated watchlist and conversation starter. The feed is largely non-algorithmic. — [blakecrosley.com design guide](https://blakecrosley.com/guides/design/letterboxd); [desirabilitylab 2025](https://desirabilitylab.com/backfill/backfill-2025-162-letterboxd-film-community); [inkl](https://www.inkl.com/news/a-movie-diary-how-letterboxd-became-a-film-review-haven-for-the-algorithm-averse)
- Critique: stats and Wrapped-style culture can push performative consumption ("watching for the feed"). — [Varsity](https://varsity.co.uk/film-and-tv/31172)

### Inferences
- Common pattern: a daily home works when its top slot answers "what changed in MY stuff since yesterday" (holdings news, your movers, friends' new logs). Generic discovery content goes below it. Spotify's familiar-top, discovery-below layout and Robinhood's holdings-first news both follow this.
- Duolingo's lesson for collectibles: make the daily unit tiny and achievable, like "check today's movers on your cards" or "scan or log one card." Bundling it with a big goal (e.g. "add 10 cards") lowered streak formation in their A/B test.
- Strava's reversal is a warning. Algorithmic reordering of a friends or social feed in a hobby community can produce backlash. Keep a chronological option for social or show content.
- For a card app, the equivalents are: "Your collection moved +$X today, top 3 movers" (Coinbase/Robinhood), "new sets/news for games you collect" (Robinhood news-on-holdings), and "friends added / pulled" (Letterboxd/Strava).

### Gaps
- No published retention or DAU numbers were found for Robinhood's home or news feed, Coinbase's "your assets moved" notifications or home, Apple Stocks, Spotify Daily Mix / Home, or Letterboxd activity.
- The Strava design team's "Understanding how athletes use the feed" Medium post returned 403 and could not be read.
- The Robinhood "new app experience" (dashboard vs portfolio) support page returned 404, so its current layout and rationale are unverified.

## 2. Notifications-in-feed vs push: "what changed since you last opened," inbox-style and dismissible cards

### Takeaway
Hard recent data on push fatigue is thin. Most widely quoted opt-out figures are old (2016) or vendor-produced. Duolingo is the strongest evidence that carefully tuned notifications compound into DAU. Robinhood's earliest home was itself an inbox of dismissible cards mixing market events with account events.

### Cited Findings
- Robinhood's 2015 home used swipeable cards mixing market events (gainers/losers, news) with personal account events (orders, transfers, dividends). — [Robinhood newsroom 2015](https://robinhood.com/newsroom/lets-get-personal)
- Duolingo: push notifications produced "dozens of small- and medium-size wins" that compounded into DAU gains year over year, and a "streak saver" notification produced "substantial improvements to retention" (no figure given). — [Lenny's / Mazal](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)
- Braze 2016 internal (non-significant) survey: 25% opted out of push because of too many notifications, and respondents said they would uninstall if frequency rose. This is old, vendor-produced and a small sample. — [Braze](https://www.braze.com/resources/articles/opt-out-of-push-notifications-why-users-do-it)
- Pushwoosh (Oct 2024, more than 16M devices) analyzed opt-in rates after Android 13 made push permission opt-in. Opt-in now varies sharply by category. — [Pushwoosh](https://pushwoosh.com/blog/android-13-opt-in-rates-research)
- Urban Airship benchmark (63M new users; date unclear): opted-in users of Utility & Productivity apps were retained 49% longer than opted-out users. This is correlational. — [Airship retention benchmarks PDF](https://grow.urbanairship.com/rs/313-QPJ-195/images/WP_App_Retention_Rates_Benchmarks.pdf)

### Inferences
- Since Android 13, push permission is opt-in on both platforms, so many users will never receive pushes. An in-app "since you last opened" module is the only channel guaranteed to reach everyone. Treat push as a pointer to the in-app module, not as the content itself.
- Recommended pattern: an inbox-style "What changed" card stack at the top of Home, covering price moves on owned or watched cards, sold comps, set releases and social activity. Make cards dismissible and collapse them once seen. Each push should deep-link to its card so push and feed agree.
- Opinion (no data): batching into one daily digest likely beats many per-event pushes for a hobby app, where events are not time-critical.

### Gaps
- No 2022-2026 study was found linking push frequency to uninstall or churn rates with credible methodology.
- No published A/B results were found for in-feed "since last visit" modules vs push.

## 3. Variable rewards, streaks and progress: pitfalls, and keeping a money home from feeling like gambling or financial advice

### Takeaway
Streaks work, but the evidence shows they need forgiveness mechanics. Duolingo's break-tolerant features measurably increased retention. In finance, regulators have taken direct action against "celebratory" and game-of-chance UI tied to trading frequency. Collectibles already contain a slot-machine-like mechanic (pack opening), so the app should not add a second one.

### Cited Findings
- Hook Model: trigger, action, variable reward, investment. Rewards come in three kinds: tribe, hunt and self. — [Farnam Street summary of *Hooked*](https://fs.blog/hooked/)
- Trading card packs are explicitly cited as the "unknown prize" variable-reward archetype, akin to slot machines. — [Medium, Behavior Design, "Hooked on Loot Boxes"](https://medium.com/behavior-design/hooked-on-loot-boxes-how-design-gets-us-addicted-79c45faebc05); applied to Clash Royale chests in [UX Collective](https://uxdesign.cc/analysis-of-clash-royales-stickiness-using-nir-eyal-s-hook-model-7c766d11a6fa)
- Duolingo Weekend Amulet (streak protection over weekends): 4% more likely to return a week later and 5% less likely to lose the streak. Learners are "highly averse to losing" streaks, and losing one is "very discouraging." Allowing breaks led to more learning long-term, and bingers churn more than pacers. — [Duolingo Blog](https://blog.duolingo.com/how-streaks-keep-duolingo-learners-committed-to-their-language-goals)
- Duolingo Streak Wager (commitment device): +14% Day-7 retention, plus significant Day-1 and Day-14 lifts. — [Duolingo Blog](https://blog.duolingo.com/how-streaks-keep-duolingo-learners-committed-to-their-language-goals)
- Robinhood removed its confetti animation in March 2021 after Massachusetts regulators cited it as gamification aimed at inexperienced investors. — [CNBC](https://www.cnbc.com/2021/03/31/robinhood-gets-rid-of-confetti-feature-amid-scrutiny-over-gamification.html)
- The SEC requested comment on "digital engagement practices" (behavioral prompts, game-like features) in Aug 2021. This was an inquiry, not a rule. — [Fortune](https://fortune.com/2021/08/27/robinhood-sec-inquiry-gamification-trading/)
- Jan 2024: Robinhood paid a $7.5M Massachusetts settlement and agreed to "permanently cease" confetti, "celebratory imagery tied to the frequency of trading," and "features that mimic games of chance." — [Boston Globe](https://www.bostonglobe.com/2024/01/18/business/robinhood-agrees-pay-75-million-settle-complaints-over-its-sales-practices/); [OSU summary](https://desis.osu.edu/seniorthesis/index.php/2024/09/24/game-over-robinhood-pays-7-5-million-to-resolve-gamification-securities-violations/)
- Duolingo's early gamification-for-its-own-sake test was neutral. Rewards not tied to the core habit did not move retention. — [Lenny's / Mazal](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth)

### Inferences
- Streak design for collectors: build in forgiveness from day one (weekend or show-week protection, earn-back), and never charge to restore a lost streak. Duolingo's own data shows break tolerance improves retention. Avoid push copy that implies loss.
- Anti-gambling guardrails, borrowing from the Robinhood consent order: no celebration animations tied to buying or selling frequency or to price gains; no randomized or "spin" reward UI; show gains and losses symmetrically and neutrally (no green confetti on up days). Label prices as market data with source and timestamp, not as "buy" or "sell" signals.
- Steer the variable reward toward the *hunt* (discovering a card's value, set completion) and the *tribe* (friends, shows), not toward money outcomes. Collectibles already contain a chance mechanic (packs), and the app should not amplify it.
- "Not financial advice" posture: frame movers as "what moved," not "what to buy." Avoid ranked "best investments."

### Gaps
- No peer-reviewed or company data was found on streak anxiety or churn caused by streak loss in 2022-2026. The Duolingo blog evidence is from 2017-2020.
- No US regulator guidance was found that applies specifically to collectibles price apps. The finance precedent is by analogy only.

## 4. Separating Home ("what's happening / for you") from Profile/Portfolio ("what I own")

### Takeaway
Major finance apps (Coinbase 2019, Robinhood dashboard/portfolio views, Collectr) split Home from Portfolio, but none of them has published its rationale or results. The best evidence is product precedent, not measured outcomes.

### Cited Findings
- Coinbase 2019: a refreshed Home screen plus a separate Portfolio tab with its own chart, returns and cost basis, alongside market insights. — [Coinbase post mirror](https://clademoore.blogspot.com/2019/12/helping-you-manage-grow-and-stay.html)
- Robinhood's newer app experience offers separate "dashboard" (customizable widgets) and "portfolio" views (search snippet; page now 404). — [Robinhood support](https://robinhood.com/us/en/support/articles/new-rh-app-experience)
- Collectr (direct competitor): portfolio value lives at the top of Home (tap the portfolio name to see changes), "Biggest Gains/Losses" movers sit in the portfolio, and the Trade Analyzer sits in the Portfolio tab. — [Collectr App Store listing](https://apps.apple.com/app/id1603892248)
- Spotify splits familiar content ("yours") on top from recommendations below within one Home. — [TechCrunch](https://techcrunch.com/?p=1956169)

### Inferences
- A workable split: Home gives a compact summary of *change* (collection delta today, top movers you own, news for your games), then discovery and community. Portfolio/Collection is the full ledger (all cards, chart, cost basis). Home links into Portfolio and does not duplicate it.
- Collectr putting portfolio value on Home means a "value-only" home is the commodity baseline. Differentiation has to come from community, shows and discovery content around it.

### Gaps
- No published A/B test or design rationale was found from Robinhood, Coinbase or another app quantifying the effect of splitting Home and Portfolio.
- Mobbin screen flows were not reviewed (that requires login).

## 5. Empty / new-user states for a personalized home (a user with 0 cards)

### Takeaway
NN/g guidance: an empty state must communicate status, teach, and give a direct path to act. Duolingo data shows the first 7 days are when retention is most fragile, so the 0-card home should drive one small first action and fill the page with non-personalized live content until then.

### Cited Findings
- NN/g's 3 guidelines (Kate Kaplan, Sep 2021):
  1. Communicate system status (don't confuse "loading" with "empty").
  2. Give learning cues in context (e.g., "Star your favorites to list them here").
  3. Give direct pathways, such as a button, or demo data like Loggly's "load demo data."

  — [NN/g, "Designing Empty States in Complex Applications"](https://www.nngroup.com/articles/empty-state-interface-design/)
- Spotify's personalized Home refresh applied only to users with 30+ days of listening history, which implies a different home for new users. — [TechCrunch](https://techcrunch.com/?p=1956169)
- Duolingo: retention is most fragile in the first 7 days. — [Lenny's Podcast](https://www.lennysnewsletter.com/p/behind-the-product-duolingo-streaks). New learners showed the largest gain from the simplified streak (+19% on a streak). — [Duolingo Blog](https://blog.duolingo.com/improving-the-streak)
- An empty view for a new user is a "massive missed opportunity" for orientation (secondary opinion). — [Smashing Magazine (2017)](https://smashingmagazine.com/2017/02/user-onboarding-empty-states-mobile-apps)

### Inferences
- For 0 cards: show a "Scan your first card" primary action, plus live non-personal modules (market-wide movers per game, new sets, upcoming shows, community posts) so Home is worth opening before any personalization. Optionally offer a "sample collection" preview (NN/g's demo-data pattern), clearly labeled.
- Ask for one lightweight preference (which games or eras you collect) to scope generic modules on day 1. Swap generic modules for personal ones gradually as cards are added, not all at once.

### Gaps
- No published case study was found with retention numbers for personalized-home empty states specifically.

## 6. Published metrics: home redesign case studies, Hook model in collectibles, Reforge/Lenny posts

### Takeaway
The only rigorous public numbers found are Duolingo's (Lenny's/Mazal and Duolingo blog). No public home-redesign case study with DAU or retention lifts was found for Robinhood, Coinbase, Strava, Spotify, Letterboxd or any collectibles app.

### Cited Findings
- Duolingo: 4.5x DAU in 4 years; CURR +21%; leaderboards +17% learning time; streak/goal split +3.3% D14 retention; Streak Wager +14% D7; Weekend Amulet +4% week-later return. — sources above ([Lenny's](https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth), [Duolingo Blog 1](https://blog.duolingo.com/improving-the-streak), [Duolingo Blog 2](https://blog.duolingo.com/how-streaks-keep-duolingo-learners-committed-to-their-language-goals))
- Unverified secondary claim: a streak-milestone animation made new learners 1.7% more likely to be active a week later (LinkedIn only; not confirmed on Duolingo's blog). — [Duolingo milestone design post (no number in excerpt)](https://blog.duolingo.com/streak-milestone-design-animation)
- Hook model applied to card collecting: only analogous analyses were found (Clash Royale, loot boxes). — [UX Collective](https://uxdesign.cc/analysis-of-clash-royales-stickiness-using-nir-eyal-s-hook-model-7c766d11a6fa)

### Inferences
- Duolingo's meta-lesson transfers: model DAU as retention states (new, current, resurrected) and optimize current-user retention first. A home redesign should be judged on D7/D14 return and on "current user" daily retention, not on session length.

### Gaps
- No Reforge material on home feeds was retrieved (paywalled / not surfaced).
- No collectibles-app (Collectr, Ludex, PSA, CardLadder) public retention or home redesign data was found.
- Lenny's Shuttleworth episode numbers (600+ experiments) were only available as a summary. The full transcript was not retrieved.
