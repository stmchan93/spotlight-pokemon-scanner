import type { GradingPrefer } from '@spotlight/api-client';

/*
  The plan's "PSA only · Best Value Grader" switch, in memory only. The plan
  always opens on PSA (owner, 2026-11-29); a card opened from the plan reads
  the switch as it stands so the card matches the row the user tapped.
*/
export const DEFAULT_GRADING_PREFER: GradingPrefer = 'psa';

let planPrefer: GradingPrefer = DEFAULT_GRADING_PREFER;

export function planGradingPrefer(): GradingPrefer {
  return planPrefer;
}

export function setPlanGradingPrefer(prefer: GradingPrefer) {
  planPrefer = prefer;
}
