# Scanner retrain from production corrections (2026-12-07)

## Plain English

**Have:** since June, real users on the production app corrected ~1,340 scans: the
scanner's first guess was wrong and they picked the right card from the list (498 of
those were also added to a collection). They also confirmed ~7,000 scans where the first
guess was right. Every one has its scan photo. 1,067 different cards, mostly Pokémon
(1,371), some One Piece (42), Riftbound (12), Lorcana (4).

**Need:** a new raw-card adapter (the small layer on top of SigLIP2 that turns a photo
into a card match) trained with these real photos, that is better on the cards people
actually scan, without getting worse at card shows.

**Plan:**
1. Copy only the labeled scan rows out of production (read-only) — done, 19,631 scans.
2. Treat "user picked a different card" as a label (local copy only; production unchanged).
3. Export the photos, import them into the training corpus. 20% of the newly seen cards are
   held back as a test set the model never trains on.
4. Train a candidate adapter (focus on this batch at 0.30, as in the v003 recipe).
5. Gate — ship only if BOTH:
   - the 204-scan show benchmark does not get worse (top-1 and top-10), and
   - the new production holdout (Tier 2 from this batch) gets better.
6. If it wins: publish on staging first, re-project every per-game index and rebuild the
   rerank pool in the new adapter space, test on the phone, then production with approval.
7. Delete the work folder (`~/spotlight-retrain-20261207`) when done.

**Risks we already learned about:**
- Sept 2026 (v004): training on binder/shop-domain AI labels made show accuracy worse at
  every mix. These are human labels from real app use, but the show gate still decides.
- "Picked a different card" is a little noisy (wrong printing, browsing). Same-set picks
  (243) are mostly printing fixes and are kept; they are the hardest cases.
- Any adapter cutover must re-project ALL game indexes and rebuild the rerank pool, or
  matches silently degrade (see project memory on index/adapter drift).

## Appendix

- Work folder: `~/spotlight-retrain-20261207` (prod extract `prod_scan_labels_20261207.sqlite`,
  export dir, logs). Batch id `prod-users-20261207`.
- Extract: `scan_events` with `selected_card_id`, created ≥ 2026-06-07, plus their
  `scan_artifacts`, `scan_prediction_candidates` and the referenced `cards` rows.
- Corrections = `selection_source='alternate' AND selected_card_id != predicted_card_id`;
  `abandoned` selections (92) are excluded.
- Images live in `gs://looty-staging` (production writes artifacts there too).
- Runbook: project memory `project_visual_retrain_runbook` (CLIP-era paths; the active
  backbone is now SigLIP2-384 with the v003 adapter).
