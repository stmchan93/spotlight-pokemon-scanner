# Art search theme eval

Checks whether art search finds the cards collectors name in Reddit theme
threads ("Pokémon eating food", "rainbow in the art", ...).

- `themes.json`: the themes, their natural-language `query`, hand-written
  deterministic `filters` (CardFilters, no LLM) and the owner-supplied labels.
- `backend/tools/eval_art_search.py`: runs every filter variant through the same
  `art_search` SQL the app uses, plus (with `--with-llm`) the theme's query and
  `alt_queries` through the real smart-search Haiku interpreter.
- `reports/` (gitignored): one JSON report per run.

## Running locally

The art tables live only on the server. Copy them (read-only on staging) into a
local DB that already holds the catalog, which also builds the art-description
text index:

```bash
backend/.venv/bin/python backend/tools/pull_art_tables_from_staging.py \
    --database backend/data/spotlight_scanner.sqlite
backend/.venv/bin/python backend/tools/eval_art_search.py --show 5
# with the Haiku interpreter (needs ANTHROPIC_API_KEY in the environment):
backend/.venv/bin/python backend/tools/eval_art_search.py --with-llm
```

`--theme <id>` limits the run; `--show N` prints each run's top N cards with
their art description.

## How labels are scored

Labels are PARTIAL known positives: recall is measured on listed items only
and says nothing about precision. Set names and numbers are unverified.

- Each label resolves to card_ids by name, then number, set and rarity hint
  (name tiers: exact name, then `<name> ex` / `<name>-GX` forms, then names
  containing it, e.g. "Swallowed Up Pikachu"). A hit on any printing of the
  same illustration (its art group: EN/JP printings, reprints) counts. A label
  that does not resolve is listed as unresolved, never guessed.
- `strict` recall = specific positives (and `named_in_post`), reported at
  @20, @50 and anywhere in the results (`all`).
- `loose` recall = `ambiguous: true` positives plus `pokemon_any` /
  `pokemon_mostly`. These name a Pokémon, not a card, so they are scored as
  "any card of that Pokémon appears". That is optimistic (the card found may
  not be the one with the fitting art), so it is reported separately and should
  not be read as real recall.
- `borderline` items are never scored.
- `negatives` / `exclude_not_kanto`: reported when they appear in the top 50
  (`neg@50`).
- `hard_negatives_category: rainbow_rare`: count of Rainbow Rare foil cards in
  the top 20 (`rainbowRare@20`).
- Metadata themes (`kind: metadata`, Kanto illustration rares): besides recall
  on the named cards, `meta_p@50` is the share of the top 50 that satisfy
  `metadata_check` (generation + rarity), i.e. whether the filter parsed right.

`multiple_forms_in_art` has an `external_list` (Dexly) that renders with
JavaScript; it could not be fetched on 2026-12-03 and is not imported.
