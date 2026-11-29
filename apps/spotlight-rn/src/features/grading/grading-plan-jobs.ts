import type { GradingPrefer } from '@spotlight/api-client';

/*
  The collection plan's running job id per account + switch, in memory, so
  reopening "Grade my collection" rejoins the run instead of starting over.
  Keyed by `sessionOwnerKey`: one account's job is never polled by another.
*/
const jobIds = new Map<string, string>();

function key(ownerKey: string | null | undefined, prefer: GradingPrefer): string {
  return `${ownerKey ?? ''}|${prefer}`;
}

export function rememberedGradingPlanJob(ownerKey: string | null | undefined, prefer: GradingPrefer): string | null {
  return jobIds.get(key(ownerKey, prefer)) ?? null;
}

export function rememberGradingPlanJob(ownerKey: string | null | undefined, prefer: GradingPrefer, jobId: string) {
  jobIds.set(key(ownerKey, prefer), jobId);
}

export function forgetGradingPlanJob(ownerKey: string | null | undefined, prefer: GradingPrefer) {
  jobIds.delete(key(ownerKey, prefer));
}

/** Test seam. */
export function resetGradingPlanJobs() {
  jobIds.clear();
}
