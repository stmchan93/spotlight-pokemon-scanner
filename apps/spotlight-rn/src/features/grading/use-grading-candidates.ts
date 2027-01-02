import { useCallback, useEffect, useSyncExternalStore } from 'react';

import {
  gradingCandidateKey,
  type GradingCandidate,
  type GradingCandidateRef,
  type GradingCandidates,
  type GradingCheckAnswer,
  type GradingChecks,
  type SpotlightRepository,
} from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

/*
  "Cards to check" (docs/grading-gems-plan-2026-12-29.md §10): one in-memory store
  shared by the Collection button, the list and the check screen, so they never
  disagree. Holds ONE account at a time, keyed by `sessionOwnerKey`: another
  account's cards are dropped, and its late responses ignored.
*/

export type GradingCandidatesState = 'loading' | 'ready' | 'unsupported' | 'error';

type Entry = { state: GradingCandidatesState; data: GradingCandidates | null; loadedAt: number };

export const GRADING_FIRST_PAGE = 10;
export const GRADING_NEXT_PAGE = 50;
/** Reused on mount while newer than this. */
const STALE_MS = 60_000;
/** Quiet reloads while the server is still working cards out; then stop asking. */
export const PENDING_REFRESH_DELAYS_MS = [3000, 5000, 8000, 12000, 20000, 30000] as const;
/** A refresh restarts when an answer or dismissal lands under it, at most this often. */
const MAX_RESTARTS = 3;

const LOADING_ENTRY: Entry = { state: 'loading', data: null, loadedAt: 0 };

let ownerKey: string | null = null;
let entry: Entry = LOADING_ENTRY;
/** Bumped by every local change and forced refresh: a response that started earlier is out of date. */
let version = 0;
/** Bumped when the account changes. */
let generation = 0;
let inflight: Promise<void> | null = null;
let inflightMore: Promise<void> | null = null;
let lastDataVersion: number | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setEntry(next: Entry) {
  entry = next;
  listeners.forEach((listener) => listener());
}

function claimOwner(owner: string) {
  if (ownerKey === owner) {
    return;
  }
  ownerKey = owner;
  generation += 1;
  inflight = null;
  inflightMore = null;
  lastDataVersion = null;
  setEntry(LOADING_ENTRY);
}

function entryFor(owner: string): Entry {
  return ownerKey === owner ? entry : LOADING_ENTRY;
}

/** The store's current data for this account (for callbacks that outlive a render). */
export function currentGradingCandidates(owner: string): GradingCandidates | null {
  return entryFor(owner).data;
}

function appendPage(data: GradingCandidates, page: GradingCandidates): GradingCandidates {
  const seen = new Set(data.candidates.map(gradingCandidateKey));
  return {
    ...page,
    // Only the first page carries it.
    collection: data.collection,
    candidates: [...data.candidates, ...page.candidates.filter((item) => !seen.has(gradingCandidateKey(item)))],
  };
}

/** Page 1, then as many more as were already on screen, so a refresh never shortens the list. */
async function readPages(repository: SpotlightRepository, atLeast: number): Promise<GradingCandidates | null> {
  let data = await repository.getGradingCandidates({ limit: GRADING_FIRST_PAGE, offset: 0 });
  let offset = data?.candidates.length ?? 0;
  while (data && offset < Math.min(atLeast, data.total)) {
    const page = await repository.getGradingCandidates({ limit: GRADING_NEXT_PAGE, offset });
    if (!page || page.candidates.length === 0) {
      break;
    }
    offset += page.candidates.length;
    data = appendPage(data, page);
  }
  return data;
}

function load(repository: SpotlightRepository, owner: string, force: boolean): Promise<void> {
  claimOwner(owner);
  if (force) {
    version += 1;
  } else if ((entry.state === 'ready' || entry.state === 'unsupported') && Date.now() - entry.loadedAt < STALE_MS) {
    return Promise.resolve();
  }
  if (inflight) {
    return inflight;
  }
  if (entry.state === 'error') {
    setEntry(LOADING_ENTRY);
  }
  const mine = generation;
  const run = async () => {
    for (let attempt = 0; ; attempt += 1) {
      const started = version;
      let result: GradingCandidates | null = null;
      let failed = false;
      try {
        result = await readPages(repository, entry.data?.candidates.length ?? 0);
      } catch {
        failed = true;
      }
      if (mine !== generation) {
        return;
      }
      if (started !== version && attempt < MAX_RESTARTS) {
        continue;
      }
      if (failed) {
        // A failed refresh keeps the cards already on screen.
        setEntry(entry.data ? { ...entry, loadedAt: Date.now() } : { state: 'error', data: null, loadedAt: Date.now() });
      } else if (result) {
        setEntry({ state: 'ready', data: result, loadedAt: Date.now() });
      } else {
        setEntry({ state: 'unsupported', data: null, loadedAt: Date.now() });
      }
      return;
    }
  };
  const promise = run().finally(() => {
    if (inflight === promise) {
      inflight = null;
    }
  });
  inflight = promise;
  return promise;
}

/** The next page. Rejects when it can't be read, so the caller can say so. */
export function loadMoreGradingCandidates(repository: SpotlightRepository, owner: string): Promise<void> {
  const { data } = entryFor(owner);
  if (!data || data.candidates.length >= data.total) {
    return Promise.resolve();
  }
  if (inflightMore) {
    return inflightMore;
  }
  const mine = generation;
  const started = version;
  const promise = (async () => {
    const page = await repository.getGradingCandidates({ limit: GRADING_NEXT_PAGE, offset: data.candidates.length });
    if (mine !== generation || !page || !entry.data) {
      return;
    }
    const merged = appendPage(entry.data, page);
    // Something changed meanwhile: keep the newer totals, take only the rows.
    const next = started === version ? merged : { ...entry.data, candidates: merged.candidates };
    // Nothing new came back: this is the whole list, whatever `total` says.
    setEntry({
      ...entry,
      data: merged.candidates.length === entry.data.candidates.length ? { ...next, total: merged.candidates.length } : next,
    });
  })().finally(() => {
    if (inflightMore === promise) {
      inflightMore = null;
    }
  });
  inflightMore = promise;
  return promise;
}

/** Show an answer at once, before the refresh that brings the new totals. */
export function applyGradingAnswer(
  owner: string,
  ref: GradingCandidateRef,
  answer: GradingCheckAnswer,
  checks: GradingChecks,
) {
  version += 1;
  const { data } = entryFor(owner);
  if (!data) {
    return;
  }
  const key = gradingCandidateKey(ref);
  const isPinned = data.tryFirst != null && gradingCandidateKey(data.tryFirst) === key;
  const before = data.candidates.find((item) => gradingCandidateKey(item) === key);
  // The pinned card is never answered, and its row can be on a page not loaded yet.
  const isNew = before ? before.answer == null : isPinned;
  const { headline } = data;
  setEntry({
    ...entry,
    data: {
      ...data,
      checks,
      tryFirst: isPinned ? null : data.tryFirst,
      headline: isNew ? { ...headline, leftToCheck: Math.max(0, headline.leftToCheck - 1) } : headline,
      candidates: data.candidates.map((item) => (gradingCandidateKey(item) === key ? { ...item, answer } : item)),
    },
  });
}

/** Take a dismissed card off the list at once. Returns an undo for a failed request. */
export function removeGradingCandidate(owner: string, ref: GradingCandidateRef): () => void {
  version += 1;
  const { data } = entryFor(owner);
  const key = gradingCandidateKey(ref);
  const index = data?.candidates.findIndex((item) => gradingCandidateKey(item) === key) ?? -1;
  const pinned = data?.tryFirst && gradingCandidateKey(data.tryFirst) === key ? data.tryFirst : null;
  if (!data || (index < 0 && !pinned)) {
    return () => undefined;
  }
  const removed: GradingCandidate | null = index < 0 ? null : data.candidates[index];
  setEntry({
    ...entry,
    data: {
      ...data,
      tryFirst: pinned ? null : data.tryFirst,
      total: Math.max(0, data.total - 1),
      candidates: data.candidates.filter((item) => item !== removed),
    },
  });
  return () => {
    const now = entryFor(owner).data;
    if (!now || now.candidates.some((item) => gradingCandidateKey(item) === key)) {
      return;
    }
    version += 1;
    const candidates = [...now.candidates];
    if (removed) {
      candidates.splice(Math.min(index, candidates.length), 0, removed);
    }
    setEntry({ ...entry, data: { ...now, tryFirst: now.tryFirst ?? pinned, total: now.total + 1, candidates } });
  };
}

export type UseGradingCandidates = {
  state: GradingCandidatesState;
  data: GradingCandidates | null;
  /** Reads the list again. Never rejects: a failure shows as `error`, or keeps the cards already loaded. */
  refresh: () => Promise<void>;
};

/** `unsupported` = an older server, or a guest: keep today's "Grade my collection". */
export function useGradingCandidates(): UseGradingCandidates {
  const { dataVersion, sessionOwnerKey, spotlightRepository } = useAppServices();
  const isGuest = useAuth()?.isGuest === true;
  const current = useSyncExternalStore(subscribe, () => entryFor(sessionOwnerKey), () => entryFor(sessionOwnerKey));

  useEffect(() => {
    claimOwner(sessionOwnerKey);
    if (isGuest) {
      return;
    }
    // Cards were added, edited or removed since the last read.
    const collectionChanged = lastDataVersion != null && lastDataVersion !== dataVersion;
    lastDataVersion = dataVersion;
    void load(spotlightRepository, sessionOwnerKey, collectionChanged && entry.state !== 'unsupported');
  }, [dataVersion, isGuest, sessionOwnerKey, spotlightRepository]);

  const refresh = useCallback(
    () => (isGuest ? Promise.resolve() : load(spotlightRepository, sessionOwnerKey, true)),
    [isGuest, sessionOwnerKey, spotlightRepository],
  );

  return isGuest
    ? { state: 'unsupported', data: null, refresh }
    : { state: current.state, data: current.data, refresh };
}

/** Test seam. */
export function resetGradingCandidates() {
  ownerKey = null;
  generation += 1;
  inflight = null;
  inflightMore = null;
  lastDataVersion = null;
  setEntry(LOADING_ENTRY);
}
