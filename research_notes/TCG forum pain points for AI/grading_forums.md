# Grading and the graded-card market: recurring pain points on collector forums (excluding Reddit and app stores)

Scope and method: web search plus full-page fetches of forum threads. All Reddit content was excluded. Coverage came mostly from **Elite Fourum** (Pokémon, highest signal for TCG) and **Collectors Universe / forums.collectors.com** (mostly sports and vintage). Searches using `site:` restrictions for **Blowout Forums, Net54 and Sports Card Forum returned almost nothing that could be fetched or indexed**. Blowout returned zero results. Net54 appeared only as search snippets, which I did not verify by fetch. The evidence base is therefore TCG-heavy through Elite Fourum, with sports and vintage context from CU. "Recurrence" counts are the distinct threads I actually opened or saw in search listings. They are a lower bound, not a census.

Quotes are verbatim as returned by page fetches. A fetch tool extracted them, and I did not read raw HTML, so treat exact punctuation as approximate.

---

## Q1. Deciding what is worth grading, and where people get it wrong (fees, turnaround, grade expectations, which grader)

### Takeaway
The dominant failure mode is **grade-expectation risk multiplied by a one-step price cliff**. A 10 makes money, a 9 often loses it once fees and months of locked-up capital are counted. Choosing a grader is an explicit tradeoff between PSA's resale premium and liquidity and CGC's lower cost and faster turnaround. Forum users do this math by hand, thread by thread. Recurrence: about 6 distinct threads (2023–2026) frame grading as EV/gamble math.

### Cited Findings
- The one-grade cliff: "for so many cards if you get a 9 then your screwed unless you pay for bulk tier @ $25" (MidEraCollector, Mar 4 2026) — [Elite Fourum: Are CGC/SGC/BGS the better value over PSA right now?](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- Grader choice framed as a gamble on cost and time: "wait the 4-5 months plus for bulk grading at $20-25 per card" vs "gambling $10-12 and 1 month at CGC" (fourthstartcg, Mar 4 2026) — [same thread](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- "PSA gives you max secondary market value, name recognition, and liquidity" / "CGC 10s will often sell for more than PSA 9s, albeit not as fast." (fourthstartcg, Mar 4 2026) — [same thread](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- "you are saving money on the buying end, you are losing money on the selling end." (Dyl, Mar 5 2026), on non-PSA slabs — [same thread](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- "the grading is only getting more expensive and lengthy" (Jazker, OP, Mar 4 2026) — [same thread](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- Capital lockup and a low hit rate: "Why freeze my money for 6 months at a time, knowing there is minimal chance for a 10" and "Their 9 prices are strikingly lower" (festa, Jan 5 2026) — [Elite Fourum: Is PSA UNGRADEABLE for Pokemon? Pack Fresh PSA 7 nightmare](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)
- Turnaround pushes modern Pokémon toward CGC: "Most cards you see right now for Modern are from CGC simply because of PSA turnaround times being so great." (festa, Jan 5 2026) — [same thread](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)
- Even pack-fresh bulk is unpredictable: "Sent in pack fresh 100 cards lots for grading. They all came from the same source right at release." / "Some lots got 95-98% of PSA10, some others as low as 42-45%." (evaner, Jan 5 2026) — [same thread](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)
- A sports/vintage expectation gap: "If it's an expensive card, guaranteed you will get a grade or 2 lower than what you expect." (Harnessracing, Sep 19 2023) — [CU: Been years since my last post but this is warranted](https://forums.collectors.com/discussion/comment/13578531)
- Self-selection as a coping strategy: "At this point I'll only send in ones that are as pristine as a modern right out of the box." (BBBrkrr, Sep 19 2023) — [same CU thread](https://forums.collectors.com/discussion/comment/13578531)
- **Upcharge risk (sports, applies to TCG).** Per search-result summaries of a CU thread on a 1972 Topps Erving, one poster said a PSA 9 at about $1.2k vs a ~$100 grading cost means "you have thrown away $500" if it misses the 10. Another said a PSA 10 worth $25K means "you are going to get upcharged to Premium 1 (so $400 more)." Search snippets only, not fetched verbatim. — [CU: new card submission and possible upcharge](https://forums.collectors.com/discussion/1083368/new-card-submission-and-possible-upcharge)
- **Workaround (sports).** Per a search snippet, one poster suggested sending the card "through Goldin (or really any auction house) and they will cover the grading costs." Snippet only. — [same CU thread](https://forums.collectors.com/discussion/1083368/new-card-submission-and-possible-upcharge)

### Inferences
- The decision users struggle with is not "what is my card worth." It is **P(10) × (price10 − cost) + P(9) × (price9 − cost) …, adjusted for months of capital lockup and grader choice.** No forum poster cited a tool that does this. They do it ad hoc, which makes it a strong fit for Ekalight's "Worth grading?" advisor.
- **AI can genuinely help** in two places. First, estimating a grade *distribution* from photos (centering is measurable, and surface and edges are partially measurable). Second, combining that distribution with per-grade sold comps and grader fee tiers. The distribution matters more than a single predicted grade, because forum pain is about variance ("95-98% … as low as 42-45%").
- **Closed-loop idea: a "Grade-EV ledger."** The user marks cards "sending to PSA (tier X, date)". The app tracks days locked and expected value. When grades come back (slab scan or cert entry), it shows predicted vs actual and realized ROI. That calibrates the user's own hit rate, and the app's priors per set and era, for the next submission. The payoff is a personal "your 10-rate on modern Pokémon is 61%" stat. The reason to return is the next submission plan. None of Collectr, PriceCharting, Card Ladder or the PSA app closes this loop. PSA's app tracks orders, not EV.
- Grader choice (PSA vs CGC) should be a first-class output: "PSA EV $X after a ~5-month wait vs CGC EV $Y after ~1 month". Ekalight is PSA-first today. The forum data says CGC is the real alternative for modern Pokémon.

### Gaps
- No Blowout, Net54 or Sports Card Forum posts on "what to grade" could be fetched. Search did not index those sites for these queries.
- I found no forum posts quantifying how often people lose money on submissions overall. The evidence is anecdotal.

---

## Q2. Submission tracking, turnaround, regrades/crossovers, grade inconsistency

### Takeaway
**Grade inconsistency is the single most recurrent complaint**, with at least 6 distinct threads from 2023–2026 across Elite Fourum and CU. It now includes PSA re-grading *down* on reholder and shifting standards. Turnaround complaints come up about 4 times, always tied to EV. I found **little forum discussion of submission-tracking UX itself**. Tracking complaints are mostly "it's slow," not "I can't see status."

### Cited Findings
- Same card, different grades: "Its a psa problem tho sending in a card a getting a grade 2 tiers different." (POKEBEAST, Mar 15 2025), and "If this was Tag the grade would at least be the same everytime" — [Elite Fourum: PSA Completely Random Grades in 2025?](https://www.elitefourum.com/t/psa-completely-random-grades-in-2025/54743?page=4)
- Shifting standards: "PSA is changing" / "Now on their website they changed the guidelines to 55/45" (POKEBEAST, Mar 15 2025). The second quote refers to centering tolerance. — [same thread](https://www.elitefourum.com/t/psa-completely-random-grades-in-2025/54743?page=4)
- **Crack-and-cross as a coping strategy:** "I cracked over 50 cards that they gave 8s and 9s. 70% were grade-bumped when I submitted to Beckett with subgrades." (chrispy, Mar 15 2025) — [same thread](https://www.elitefourum.com/t/psa-completely-random-grades-in-2025/54743?page=4)
- Reholder is not regrade: "Reholdering within their service only replaces the slab, and there is no reassessment." (eevee, Mar 15 2025). That 2025 understanding is contradicted by the Jan 2026 thread below, where a reholder dropped a grade.
- Grade dropped on reholder: "Most notably, this one that went from a 10 to an 8." (evaner, Jan 5 2026); "they dropped the grade during reholder, I would not be happy." (codytcas); "If they can't respect their older grades within a reasonable margin of error" (tstark20) — [Elite Fourum: Pack Fresh PSA 7 nightmare](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)
- "It's a lack of consistency at scale." (cpbog1, Jan 4 2026); "1 submission = 1 (maybe 2?) graders on one day at one time = 1 datapoint." (pfm) — [same thread](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)
- Counterpoint: "Nobody is saying PSA is perfectly consistent, but over a large enough sample size they are." (Will, Mar 15 2025) — [Elite Fourum: PSA Completely Random Grades in 2025?](https://www.elitefourum.com/t/psa-completely-random-grades-in-2025/54743?page=4)
- **Sports/vintage (2023):** "There is zero consistency in their grading right now" (Sonnys88); "it appears they are grading the surface tougher." (olb31); "The graders (probably quite inexperienced) have a certain quantity and quota on a daily basis" (belz); "PSA will not get another penny from me." (belz, OP) — [CU: Been years since my last post but this is warranted (Sep 2023)](https://forums.collectors.com/discussion/comment/13578531)
- **The same complaint in 2011 (old, labeled):** "So, honestly, how can there be such significant differences resulting in the same grade?" (Dakillo, Oct 10 2011) and "not sure that it would be worth bankrolling several submissions of the same card" — [CU: PSA grading perspectives (2011)](https://forums.collectors.com/discussion/833035/psa-grading-perspectives). The pain has lasted at least 15 years.
- 2025 CU threads: per search summaries, posters noted that the PSA cert page showed both the original grade and a resubmitted different grade, and asked whether PSA regrades its own slabs. Snippets only. — [CU comment 13947373](https://forums.collectors.com/discussion/comment/13947373), [CU comment 13947008](https://forums.collectors.com/discussion/comment/13947008)
- Tracking: per search snippets, CU and Elite Fourum threads ask whether orders get "stuck at Order Arrived" and quote PSA's turnaround rules. One older Elite Fourum post (2019) recommends emailing PSA if an order goes 2+ months without reaching Research & ID. Snippets only. — [CU: any psa experts on here](https://forums.collectors.com/discussion/1083229/any-psa-experts-on-here), [Elite Fourum: PSA Return Times](https://elitefourum.com/t/psa-return-times/41647)

### Inferences
- **AI help:** an AI can't fix grader inconsistency. It *can* quantify it. Combining pop-report deltas and a user's own submissions gives a realistic grade *band* ("expect 8–10, 55% chance of a 10") instead of a false point estimate. It can also flag "crack-and-cross candidates": PSA 9s whose photo-based centering and surface estimates look like a 10, where BGS or CGC crossover EV is positive. This exactly mirrors chrispy's manual workflow.
- **Closed loop: a "Submission tracker with return-day reveal."** The user logs the order number, or the app imports it if PSA permits. Status pushes arrive as PSA updates. On grades-posted day, the user does a "reveal" that compares predicted vs actual per card and suggests next actions: list it, crack-and-cross, or hold. The reveal moment is a natural social-feed share. The PSA app already tracks order status and shows grades, so the differentiator is the prediction comparison plus next-action EV, not status itself.
- The grader-inconsistency debate also supports a **"consistency" stat per grader by set or era from community outcomes** (e.g., "users' PSA 10 rate on SV-era pack-fresh: X% this quarter"). This needs volume, so it is a later play.

### Gaps
- I found no forum threads that specifically complain about the PSA app's submission-tracking UX. Either it's not a forum-level pain point or it lives on Reddit and in app reviews, which are out of scope.
- I could not fetch Blowout Forums threads on turnaround.

---

## Q3. Pricing graded cards: real comps, pop reports, price per grade, distrust of listed values

### Takeaway
Forum posters treat comps as **contested evidence, not truth**. They suspect cherry-picking, outliers, uninformed cheap sales and auction-vs-BIN distortions. There is also a persistent **grader premium** (PSA > CGC/BGS/SGC) that tools rarely normalize. Recurrence: about 3–4 threads, a smaller cluster than inconsistency.

### Cited Findings
- "“comps” are just a narrative tool used to justify a price" (fourthstartcg, Apr 13 2025); "Sold listings are data and some data is better than others." (pfm) — [Elite Fourum: Should all comps be treated equal?](https://www.elitefourum.com/t/should-all-comps-be-treated-equal/55400)
- "However people often misinterpret comps unknowingly or intentionally out of self-interest." (banks, Apr 14 2025); "Cherry picked specific comps or sales of interest" (silversnorlax204); "dirt cheap single comps with those sellers clearly not knowing what they are selling" (joponnes); "I disregard auction prices in general for comps (as a seller)." (emseasqrd) — [same thread](https://www.elitefourum.com/t/should-all-comps-be-treated-equal/55400)
- "no, past comps dont matter for rare collectibles unless its some modern junk" (tidaldreams, Apr 13 2025) — [same thread](https://www.elitefourum.com/t/should-all-comps-be-treated-equal/55400)
- The opening post cites shill bidding as a reason a comp might be an outlier (per the fetch summary, not quoted verbatim) — [same thread](https://www.elitefourum.com/t/should-all-comps-be-treated-equal/55400)
- Grader premium: "If your card hits a 10 in PSA vs a 10 in CGC, PSA would be a much better value" (CaptainFish, Mar 4 2026) — [Elite Fourum: Are CGC/SGC/BGS the better value…](https://www.elitefourum.com/t/are-cgc-sgc-bgs-the-better-value-over-psa-right-now/61023)
- Grade-market discontinuity post-reholder: festa says PSA "tacitly stated that a plethora of cards graded prior are not worthy of a 10." This implies cert-vintage matters to buyers. — [Pack Fresh PSA 7 nightmare](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2). It is echoed by "It is getting to the point where I trust the "older" certs" (alleybro, Feb 1 2026) — [Elite Fourum: Repaired cards marked as Altered by PSA](https://www.elitefourum.com/t/repaired-cards-marked-as-altered-by-psa/60443)
- Sports: per a search snippet, one CU poster found Card Ladder "expensive, and lacking the cards I collect" and uses "the PSA realized prices database" instead. Snippet only. — [CU: Card ladder experiences](https://forums.collectors.com/discussion/comment/13475787)

### Inferences
- **AI help (genuine):** classifying comps. Is the sale auction or BIN, accepted best offer, outlier, mis-titled, a different grader, a qualifier, or a suspected alteration? Then show *why* a price is what it is: "5 sales used, 2 excluded (auction outlier, CGC mislabeled)". Explainable comps address the trust problem directly. Ekalight's existing PPT verification tiers (scrydex/aspects/title; unverified hidden) already lean this way. Surfacing the exclusion reasons in the UI would be the forum-facing differentiator.
- **Grader-normalized price ladder** per card (PSA 10 / CGC 10 / BGS 9.5 / PSA 9 …) answers "is a CGC 10 worth more than a PSA 9 here" directly. That is a recurrent explicit question. Card Ladder and PriceCharting show per-grade prices. Few tools juxtapose graders for the same card, and none I saw explains exclusions.
- **Closed loop:** a watchlist price target on a specific grade ("alert me when a PSA 9 sells under $X") plus a "comp disputes" button where a user flags a bad comp. The fix is reflected next visit, which gives a reason to return and improves data. PriceCharting has a "Report" link for misclassified listings ([PriceCharting methodology](https://www.pricecharting.com/page/methodology)), so this is partially covered there.

### Gaps
- I found no forum discussion of pop reports specifically, such as pop growth crushing PSA 10 prices. This likely exists but wasn't surfaced in my searches.
- No forum threads on Collectr's graded pricing accuracy surfaced.

---

## Q4. Fakes: fake slabs, trimmed/altered cards, cert verification

### Takeaway
Alteration (trimming, polishing/"repair", chemical fills) **inside genuine slabs** is a fast-growing 2026 Pokémon concern. Collectors increasingly distrust *recent* certs and self-police by inspecting PSA's hi-res scans. Fake slabs and cert-swaps are a secondary, older concern. Recurrence: about 5 threads in 2026 on Elite Fourum alone (altered/trimmed warning, repaired→altered, the PSA fraud report thread, the PWCC trimmed controversy, and "fake or original").

### Cited Findings
- "sellers are attempting to hide whitening, edge wear, or poor centering." / "By analyzing PSA's high-resolution scans, I've been able to identify these hidden traces of tampering." (charizard7221, Feb 27 2026) — [Elite Fourum: A Warning to the Community: The Rise of Altered/Trimmed Graded Cards](https://www.elitefourum.com/t/a-warning-to-the-community-the-rise-of-altered-trimmed-graded-cards/60941)
- "graders spend less than a minute on the entire card." (Nightvulture, Jul 16 2026); "where is your evidence. It is your word vs whoever graded these" (RoyalOak, Jul 16 2026). The second shows that crowd-sourced alteration calls are contested. — [same thread](https://www.elitefourum.com/t/a-warning-to-the-community-the-rise-of-altered-trimmed-graded-cards/60941)
- Natural variation confounds detection: "Card size can vary, I have two cards that are cut too small" (Nightvulture); "odd inconsistent corner cuts have been typical forever" (eeveeteam) — [same thread](https://www.elitefourum.com/t/a-warning-to-the-community-the-rise-of-altered-trimmed-graded-cards/60941)
- "this trend is worse than the controversial "cleaning"/ "polishing" of cards." (Essoman, Mar 1 2026) — [same thread](https://www.elitefourum.com/t/a-warning-to-the-community-the-rise-of-altered-trimmed-graded-cards/60941)
- Repaired cards rejected: "So the result was all cards in the order were not graded and sent back by PSA." (sircharleszard, Feb 1 2026); "After _adding_ a chemical compound that fills in scratches." (brendantheclayboy); "possibly contacting psa about it not knowing they bought an altered card and wanting a refund?" (alleybro) — [Elite Fourum: Repaired cards marked as Altered by PSA](https://www.elitefourum.com/t/repaired-cards-marked-as-altered-by-psa/60443)
- Cert-age heuristic, plus a counterpoint: "It is getting to the point where I trust the "older" certs" (alleybro) vs "So i wouldnt make a hasty generalization that new cert = polished" (gdark) — [same thread](https://www.elitefourum.com/t/repaired-cards-marked-as-altered-by-psa/60443)
- A May 2026 thread discusses PSA's fraud report. Per search summary, PSA said Pokémon alteration rose "over 400%" year over year vs 1.6% for sports. A commenter cautioned that a percentage without base counts can mislead. — [Elite Fourum: PSA Fraud Report Identifies 400% Increase in Altered Pokemon Cards](https://www.elitefourum.com/t/psa-fraud-report-identifies-400-increase-in-altered-pokemon-cards/62305). Corroborating press: [ICv2](https://www.icv2.com/articles/news/view/62339/pokemon-tcg-card-counterfeiting-surged-2025) (not a forum).
- **Sports (Net54, search snippets only, not fetched):** "We do know that card doctors targeted high end vintage cards to alter." — [Net54: PSA Debacle - What to do for a Novice Collector?](https://net54baseball.com/showthread.php?p=1917687); "The trimmed cards that I have seen all have a noticeable gap, indicating that the card would be loose and move around inside the slab." — [Net54: PSA slab question](https://net54baseball.com/showthread.php?p=2081909). Applies equally to TCG.
- Cert-swap and fake verification sites: non-forum guides note fakes reuse real cert numbers in a different card's holder, and that fake PSA-lookalike verification sites exist — [Cardlines](https://cardlines.com/identify-fake-sports-card-slabs) (non-forum, lower weight).

### Inferences
- **AI help (genuine, high value):** comparing a user's slab photo, or the listing photo, against (a) PSA's own cert image for that cert number and (b) the canonical card image. This catches **cert-swaps**: the cert is real but the card inside differs. It can also flag dimension or corner anomalies relative to the factory spec for that print run. The forum's manual method, eyeballing PSA hi-res scans, is exactly this. Ekalight's slab scanning + cert read + visual identity matcher already has most primitives. Comparing the identity match against the cert's declared card is a cheap first step. Trim detection is hard. The thread shows false positives from natural cut variation, so present it as a "look closer" flag, never a verdict.
- **Closed loop: "Verify before you buy" at card shows.** Scan the slab, the app confirms cert ↔ card identity ↔ PSA image, and the card is saved to the watchlist or collection with a "verified at scan" badge. The badge carries into the social feed and listings. It fits Ekalight's card-show guide well. The PSA app offers cert lookup, which covers basic verification, but not cross-checking the card inside against the cert.
- Do not build a crowd "accuse this cert" feature. The RoyalOak exchange shows it would create defamation and dispute risk.

### Gaps
- I couldn't fetch any Blowout or Sports Card Forum fake-slab threads.
- The fraud report's raw counts are unknown.

---

## Q5. Tracking graded vs raw, and outcomes of past submissions

### Takeaway
Forum collectors track graded holdings **loosely**: spreadsheets, the PSA set registry, vault insured values, or "ballpark every few months". I found **no one tracking submission outcomes systematically** (predicted vs received grade, ROI per submission). Recurrence is about 4 threads on tracking, all general. Older threads (2023) show the same.

### Cited Findings
- "Manually updating the value via an Excel sheet also becomes quite a task the more the collection grows." (genchiro, May 7 2023); "Collectr is missing a lot of Japanese cards." (genchiro) — [Elite Fourum: How do you keep track of the value of your collection? (2023)](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383)
- "PSA set registry app shows PSA value prices and auction prices that updates regularly." (bigmoneyflameboi); "I just ballpark my graded cards every few months." (mrtonyz); "stick everything in the pwcc vault and just assume the number is somewhere around the insured value." (needszeebs); "it’s also difficult to track everyday-price for each card." (omic) — all May 7 2023, [same thread](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383)
- "I also use Collectr. But it’s whatever. I don’t really check the value." (Charizard1020, 2023) — [same thread](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383)
- Other tracking threads exist: spreadsheets per collection goal and a PSA inventory template with pop data (from search summaries) — [Elite Fourum: What Does Your Collection Excel Spreadsheet Look Like?](https://www.elitefourum.com/t/what-does-your-collection-excel-spreadsheet-look-like/25034), [Elite Fourum: Pokemon inventory master document template](https://www.elitefourum.com/t/pokemon-inventory-master-document-suggestions-template/25762)
- Submission outcomes are reported only as anecdotes: "I had a PSA submission I received back a couple days ago, in which I received 0 10s." (awsmofo, Jan 5 2026) — [Pack Fresh PSA 7 nightmare](https://www.elitefourum.com/t/is-psa-ungradeable-for-pokemon-pack-fresh-psa-7-nightmare/59996?page=2)

### Inferences
- The **raw → submitted → graded lifecycle** is untracked everywhere. A card should move states in-app (raw → "at PSA" → slab with cert), keeping cost basis plus grading fee, and the outcome should feed back into the advisor. That is the closed loop in Q1 and Q2. It also gives Ekalight a proprietary "predicted vs actual grade" dataset to calibrate its EV model. That is a moat Collectr, PriceCharting and Card Ladder don't have.
- **AI help:** the chat assistant can do the bookkeeping ("I sent these 12 to PSA bulk today" → moves cards to "at PSA" and logs fees). On return ("my order came back, here's a photo of the slabs") it slab-scans and reconciles. This kills the spreadsheet chore genuinely.
- The JP gap remains a tracker pain point (Collectr missing JP, 2023). Ekalight's JP coverage is a differentiator, within the known JP pricing caveats.

### Gaps
- All tracking evidence on Elite Fourum dates from 2023. I found no 2025–2026 forum threads on tracking tools.

---

## Q6. What people say about existing tools (PSA app, PriceCharting, Card Ladder, Collectr, AI pre-grading/TAG)

### Takeaway
Forum talk about tools is thin. The dominant tool topic is **skepticism toward "AI grading" claims** (TAG). People want accuracy statistics and margins of error, not marketing. On pricing tools, the complaints are coverage gaps (Collectr JP, Card Ladder sports niches) and cost (Card Ladder).

### Cited Findings
- TAG/AI grading skepticism: "Human decision making is still part of the process, no matter how futuristic they try to make it sound" and "I also do not buy the idea that TAG's grading is some kind of stricter, fully objective standard" (bigtechbill, Apr 6 2026); "I would be interested in seeing their statistics on accuracy and the margin of error" (Dyl, Apr 10 2026); "If they are doing this already then something is wrong since misgraded cards still are appearing." (lyleberr) — [Elite Fourum: TAG, im rooting for you buddy](https://www.elitefourum.com/t/tag-im-rooting-for-you-buddy/61474?page=5)
- "TAG comps against random PSA 10s are a complete distraction." (bigtechbill) — [same thread](https://www.elitefourum.com/t/tag-im-rooting-for-you-buddy/61474?page=5)
- The opposite view from a 2025 thread: "If this was Tag the grade would at least be the same everytime" (POKEBEAST) — [PSA Completely Random Grades in 2025?](https://www.elitefourum.com/t/psa-completely-random-grades-in-2025/54743?page=4). Collectors are split. Machine consistency is the appeal, and opaque accuracy is the doubt.
- TAG itself says it uses "machine-learning" and that defects "are thoroughly reviewed by human grading experts" (vendor page, not forum) — [TAG help](https://help.taggrading.com/en/articles/6747668-is-tag-grading-ai)
- Vendor-only accuracy claims for AI pre-grade apps (e.g., "89% within one grade") exist but are self-published. One comparison site notes most apps don't publish accuracy (non-forum, low weight) — [pregradecards](https://pregradecards.com/blog/are-ai-grading-apps-accurate), [cardgrade.io](https://cardgrade.io/best-ai-card-grading-apps)
- Collectr: "missing a lot of Japanese cards" (2023) — [Elite Fourum](https://www.elitefourum.com/t/how-do-you-keep-track-of-the-value-of-your-collection/41383). PSA registry is used for graded valuation (same thread).
- Card Ladder (sports, CU, search snippet): "expensive, and lacking the cards I collect" — [CU](https://forums.collectors.com/discussion/comment/13475787)

### Inferences
- An Ekalight pre-grade feature will meet **the same skepticism as TAG** unless it publishes its own accuracy: a calibration chart of predicted vs actual PSA grades from users' returned submissions. The closed loop in Q1/Q5 produces exactly that evidence, so the feature and its trust story reinforce each other.
- Positioning: frame it as a "grade *range* + EV", never "AI grade". Show measured centering, which is objective and verifiable, separately from surface and edge guesses. The forum distrusts "objective AI" rhetoric.
- Coverage by competitors: per-grade price ladders (Card Ladder, PriceCharting); cert lookup and order tracking (PSA app); portfolio value (Collectr, PSA registry). **Not covered by any of them, per forum evidence:** grade-EV with grader choice, predicted-vs-actual submission ledger, cert↔card-identity verification, and explainable comp exclusions.

### Gaps
- No forum posts on the Rare Candy or TCGplayer apps for graded cards surfaced.
- There was little direct forum commentary on the PSA app's features. That probably sits in app reviews or Reddit, both out of scope.
- Blowout, Net54 and Sports Card Forum opinions on tools could not be retrieved.

---

### Recurrence summary (distinct threads found, lower bound)
| Pain point | Threads | Years | TCG-specific? |
|---|---|---|---|
| Grade inconsistency / shifting standards / reholder downgrades | ~6 (EF ×2 fetched, CU ×2 fetched, CU 2025 snippets ×2) | 2011, 2023, 2025, 2026 | Both; strongest on Pokémon 2025–26 |
| Is it worth grading / fee + turnaround EV / grader choice | ~6 (EF ×2 fetched, CU ×2, EF listings ×2+) | 2023–2026 | Both |
| Alteration / trimming / polishing inside real slabs | ~5 (EF 2026) + Net54 snippets | 2026 | Pokémon surge; sports long-standing |
| Comp distrust / grader premium in pricing | ~3 | 2025–2026 | Both |
| Tracking graded holdings / no outcome tracking | ~4 | 2023 | Both |
| AI grading skepticism (TAG) | ~2 | 2025–2026 | Pokémon |
