# Slab Check: fake-slab detection plan (2026-12-20)

Status: PLAN. Nothing built yet. Phase 0 is an offline experiment; no app or production change until it passes.

## The idea in plain English

A user scans a graded slab before buying it. Ekalight runs a set of checks and answers
**"N red flags found"** or **"no red flags in N checks"**. Never "authentic".

The checks come in three layers:

1. **Consistency checks**: the QR code, barcode, printed cert number and the card inside all agree.
   Catches lazy fakes and swapped labels. No training needed.
2. **Label layout check**: PSA prints every label of an era with the same font, sizes and spacing.
   We measure ~1,000 real labels from eBay photos to learn what "normal" is, then flag a label whose
   spacing, character shapes or card position fall outside that range. Catches good clones like the
   Reddit Mega Charizard X case (real cert copied onto a fake slab). Statistics, not a neural network.
3. **Cert history**: an hourly job reads new graded eBay listings (official API) and saves
   cert -> card, price, seller, photo link, date. Flags the same cert on a different card, the same
   cert from two sellers at once, and gives a "this slab sold for $X in March" history.

Who it is for: buyers off eBay (Facebook, shows, local), who get no authentication at all, and anyone
checking a slab before paying. Sold as part of Pro ("check any slab before you buy"); serious red
flags always show for free.

## What we have vs what we need

| Piece | Have | Need |
|---|---|---|
| Read slab label text with positions, QR codes and barcodes on the phone | YES: native module `spotlight-slab-scanner` (ML Kit text + barcode, iOS and Android) returns text blocks with bounding boxes and barcode payloads | Return character-level boxes (today: blocks); keep the full-resolution label crop |
| Parse grader, grade, cert from the label | YES for PSA: `psa-slab-parser.ts` | CGC/BGS/TAG later |
| Identify the card inside the slab | YES: visual scanner | Compare its answer to the label's card name/number |
| eBay listings with cert numbers | YES: Browse API keys in backend. Tested 2026-12-20: cert number in 65 of 90 graded listings (72%), in `conditionDescriptors` ("Certification Number"), only via getItem, never in search results | Hourly collector + storage |
| eBay call budget | Browse 5,000/day (app already uses some); **getItems bulk 5,000/day x 20 items, unused** | Confirm getItems returns `conditionDescriptors` |
| Scale | 1.28M live graded Pokemon listings; ~21K new per day (eBay counts, 2026-12-20) | Backfill ~2 weeks, then ~1,100 bulk calls/day |
| Known fakes to test against | none | 30-50 from Reddit/Discord "is this fake" threads with consensus + fake-slab guides (testing only; ask authors before using images anywhere public) |
| Real label photos per era | none saved | ~1,000+ per PSA label design. eBay photos only if the license allows (see Decisions 3). Fallbacks: slabs photographed at the owner's card shows with vendor permission, users' own slab scans (with consent in the privacy policy), the owner's own slabs |

## Phases

### Phase 0: prove it offline (1-2 weeks, no app change)

1. **Read eBay's API License Agreement** (owner, ~20 min; Claude can summarize): how long we may store
   listing data, whether we may store/derive from photos, display rules. Blocks steps 3-5 if photos
   can't be stored or measured.
2. **Bulk-call check**: confirm `getItems` (20 per call) returns `conditionDescriptors` with the cert.
3. **Collect real labels**: pull ~1,000 recent PSA graded Pokemon listings (newest label design first),
   save cert, title, grade, main photo. Mostly real by base rate.
4. **Build the label measurer** (Python, offline):
   - find the label's 4 corners, flatten it to a standard rectangle
   - run text recognition, get word/character boxes
   - measure, as fractions of label width: line starts and heights, line gaps, where the cert number
     ends vs the line above, letter gaps, widths of "0" and "1", slant of "#", card position in the
     window
   - learn the normal range of each measurement per label design (and per grade line, since
     "GEM MT 10" vs "MINT 9" shifts the layout)
   - photo-quality gate: reject blurry, steep-angle or glare photos instead of scoring them
5. **Collect 30-50 known fakes** from public threads where people agreed it was fake (example: the
   Mega Charizard X ex PFL #125 PSA 10 thread, cert 157506539 shown in the listing).
6. **Score**: fakes + ~200 held-out real labels. Report catch rate and false-alarm rate.

**Pass bar (proposed):** catches most of the test fakes AND flags under ~2% of real labels.
A false alarm on someone's real $1,900 slab costs more trust than a missed fake.
If it fails, stop here: we lost ~2 weeks and learned what's measurable.

### Phase 1: consistency checks in the app (~1 week, can run alongside Phase 0)

- QR code: link is on the real grader domain (psacard.com, etc.) and contains the same cert as the label.
  Catches the cloned-verification-page trick.
- Barcode payload == printed cert number.
- Label card name/number == what the visual scanner sees inside the slab.
- "Verify on PSA" button that opens PSA's page for the user (a link only).
- Result screen: checklist of passed / failed / couldn't check. Copy: "red flags", never "authentic".
- Tracking: slab_check_started / slab_check_result {flags, checks_run}.

### Phase 2: cert history collector (~1 week)

- Hourly job: search newly listed graded Pokemon (price floor $50+), then getItems in batches of 20.
- Store: listings (item id, cert, grader, grade, title, price, seller, photo URL, listed/ended dates,
  matched card_id) and certs (cert -> all appearances).
- Backfill: $100+ first (~675K listings, about a week of bulk calls).
- Flags: same cert on a different card; same cert from two sellers at once; same cert resold
  repeatedly in a short window (possible pumping; also exclude from pricing).
- Track daily call use; stay inside the budget the app's other features need.

### Phase 3: Slab Check v1 in the app

- One guided scan (front, then back), with an on-screen frame for the label.
- Runs: Phase 1 checks + layout check (if Phase 0 passed) + cert history lookup.
- Free: summary and any serious red flag. Pro: full history, photos, measurements.
- Ships to staging first (OTA), owner tests, then production with approval.

### Later

- Compare against an earlier photo of the same cert (from our history) when one exists.
- Learned model for hologram texture / print pattern once we have a few hundred fakes.
- CGC, BGS, TAG labels.
- Blockchain vaults (Courtyard, Collector Crypt) as a second cert source, if their records include certs.
- Free web page: type a cert, get the summary (search traffic -> app).

## Decisions

1. **PSA cert API: NO (owner, 2026-12-20).** Keep the repo rule. Made-up certs are covered by the
   "Verify on PSA" link the user taps; no automatic PSA lookup, no PSA images.
2. **Fake examples: YES (owner, 2026-12-20)**, public "is this fake" thread photos for internal testing
   only; the owner will help find them. Never shown in the product or marketing without the author's OK.
3. **eBay terms: READ 2026-12-20 (agreement dated Sept 3, 2025). Verdict below under "eBay license verdict".** Earlier note, kept for history: The developer site blocked automated reading (HTTP 403), so the
   owner must open developer.ebay.com/join/api-license-agreement and paste it. Search summaries (not
   verified against the live text) say: (a) the June 2025 agreement bars using eBay Content to "train
   algorithms, conduct machine learning ... develop synthetic data sets", at least for Restricted APIs,
   and one summary says for all content (s.9.10); (b) eBay Data must be destroyed when no longer needed
   and within 30 days of a trigger; (c) older versions required displayed listing info to be no more
   than 6 hours old. If (a) covers the Browse API, learning label "normal ranges" from eBay photos is
   out, and (b) limits a long-lived cert history. Options then: ask eBay developer support in writing;
   or use non-eBay real labels (below).

## eBay license verdict (read 2026-12-20, agreement dated Sept 3, 2025)

Not legal advice; plain reading of the text the owner pasted.

| Plan piece | Allowed without eBay's written permission? | Clause |
|---|---|---|
| Learn "normal label" ranges from eBay photos (Phase 0) | **NO.** The ban covers ALL eBay Content, not just Restricted APIs: "Use eBay Content ... to train algorithms, conduct machine learning, develop synthetic data sets". eBay Content includes images | Restricted Activities |
| Long-lived cert history built from eBay listings (Phase 2) | **NO.** Only "limited intermediate copies ... deleted when no longer required"; displayed content must be deleted once no longer public; no storing eBay Content beyond allowed purposes; eBay owns anything derived from it | 3.1(b), 8.1(b), Restricted Activities, 5 |
| Live check at scan time: look up current eBay listings for that card/grade, read their certs, warn "this cert is listed on eBay right now", store nothing | **Likely yes.** Displaying current eBay Content in the app, kept fresh (listing info no more than 6 hours old) | 3.1, 8.1(b), 8.1(c) |
| Fair-price check that models prices for items listed on eBay from eBay data | **NO**: "Use eBay Content ... to suggest or model prices for items listed on eBay Site" | Restricted Activities |
| Public marketing that mentions the eBay Developers Program | Needs eBay approval | 18 Publicity |

Consequences:
- Phase 0 real labels must come from NON-eBay sources: slabs photographed at the owner's card shows (vendor permission), users' own slab scans (privacy-policy consent), the owner's slabs. Fakes from public threads (internal testing only).
- Phase 2 becomes a LIVE lookup (no database) unless eBay grants written permission. Worth asking: fraud prevention helps eBay's own Authenticity Guarantee. Contact via the eBay Developers Program support.
- Existing features worth a compliance look (pre-existing, not part of this plan): anything that compares an eBay listing's price to our market price (deal radar "under market", lowest-listed, eBay-sourced graded comps).

## How to collect fakes (owner)

For each fake, save into one folder per case (e.g. `qa/fake-slabs/<short-name>/`, gitignored until
we decide):
- every photo from the thread (front, back, close-ups), plus the real comparison photo if posted
- `info.txt`: thread link, date, card + grade + cert as printed, grader, why people said fake
  (the specific tells), and whether it was confirmed (eBay/PSA returned it, seller refunded)
- skip cases with no agreement or where the only evidence is "looks off"

Target: 30-50 PSA cases, newest label design first, then 10-20 older-label cases.
Good places: r/PokeGrading, r/PokemonTCG and r/pkmntcgcollections "real or fake" posts, the
Vx Discord guide shared 2026-12-20, NerdBeak's counterfeit slab guide.

## Risks

- Fakers adapt (fonts were already fixed on some fakes). Layout ranges must be refreshed as fakes improve.
- Photo quality from beginners: handled by the quality gate + retake prompt, not by guessing.
- Legal/trust: wording is always "red flags found / none found"; never certify.
- eBay call budget shared with live features (lowest listed, deal checks).

## Appendix: code pointers

- Native label + barcode reading: `apps/spotlight-rn/modules/spotlight-slab-scanner/` (ML Kit; formats include QR, Code128, PDF417, DataMatrix).
- Label parsing: `apps/spotlight-rn/src/features/scanner/psa-slab-parser.ts`; label crop: `scanner-slab-target.ts`.
- Cert resolution on the backend: `backend/slab_cert_resolver.py` (barcode-vs-cert match already exists).
- eBay Browse client: `backend/ebay_comps.py` (token, base URL), `backend/ebay_listings.py`.
- 2026-12-20 probe scripts (not committed): getItem cert test 65/90; rate limits Browse 5,000/day, item.bulk 5,000/day.
- Related: `docs/slab-cert-first-rebuild-implementation-spec-2026-04-11.md`, `docs/react-native-ml-kit-psa-slab-plan-2026-04-29.md`.
