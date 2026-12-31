import { useCallback, useEffect, useRef, useState } from 'react';

import { gradingCandidateKey, isGradingMonthlyLimitError, type GradingCandidate } from '@spotlight/api-client';

import { outOfChecks } from '@/features/grading/grading-candidates-format';
import { readCheckPlan, servedCheckPlan } from '@/features/grading/grading-check-session';
import { currentGradingCandidates } from '@/features/grading/use-grading-candidates';
import { useScreenFocused } from '@/features/grading/use-screen-focused';
import { candidatePaywallHeadline } from '@/features/monetization/candidate-paywall-headline';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { useAppServices } from '@/providers/app-providers';

export type GradingCheckSource = 'try_first' | 'list' | 'next';

/** The 4th check's paywall title; without the list's numbers, the source's own default. */
export function fourthCheckPaywall(owner: string): { headline?: string } {
  const headline = currentGradingCandidates(owner)?.headline;
  return headline ? { headline: candidatePaywallHeadline(headline, 'fourth_check') } : {};
}

type BlockedCheck = { owner: string; candidate: GradingCandidate; source: GradingCheckSource };
let blockedCheck: BlockedCheck | null = null;

/**
 * The check screen found the free checks gone. It closes, and the list under it opens
 * the paywall, so "Maybe later" lands on the list and buying Pro continues to this card.
 */
export function handBackBlockedCheck(check: BlockedCheck | null) {
  blockedCheck = check;
}

/** Ignores a second tap while the screen is sliding in. */
const REOPEN_GUARD_MS = 800;

/**
 * Open a card's check, or the paywall once the free checks are gone. Buying Pro
 * there continues to that card; "Maybe later" leaves the person where they were.
 *
 * With no free checks left the server is asked before leaving this screen: a card
 * already counted this month still opens free, and only the server knows which those are.
 * An answered card is always free, so it opens at once.
 */
export function useOpenGradingCheck(
  onOpen: (candidate: GradingCandidate, source: GradingCheckSource) => void,
  /** The list: takes over a check the screen above it couldn't open. */
  { takesBlockedChecks = false }: { takesBlockedChecks?: boolean } = {},
) {
  const { sessionOwnerKey, spotlightRepository } = useAppServices();
  const { isPro, openGate, paywallEnabled, refresh } = useProGate();
  const focused = useScreenFocused();
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const waitingRef = useRef<{ candidate: GradingCandidate; source: GradingCheckSource; left: boolean } | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const open = useCallback(async (candidate: GradingCandidate, source: GradingCheckSource) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    waitingRef.current = null;
    let blocked = false;
    try {
      if (
        candidate.answer == null
        && outOfChecks(currentGradingCandidates(sessionOwnerKey)?.checks)
        && !servedCheckPlan(sessionOwnerKey, candidate)
      ) {
        setOpeningKey(gradingCandidateKey(candidate));
        if (isPro) {
          // Just bought: have the server catch up first.
          await refresh({ recheck: true });
        }
        try {
          await readCheckPlan(spotlightRepository, sessionOwnerKey, candidate);
        } catch (error) {
          // Any other failure opens the screen, which explains it and offers a retry.
          blocked = isGradingMonthlyLimitError(error) && paywallEnabled && !isPro;
        }
      }
      // The person left, or something else opened on top, while the server answered.
      if (!mountedRef.current || !focusedRef.current) {
        return;
      }
      if (blocked) {
        waitingRef.current = { candidate, source, left: false };
        openGate('grading_candidate_check', fourthCheckPaywall(sessionOwnerKey));
      } else {
        onOpenRef.current(candidate, source);
      }
    } finally {
      if (mountedRef.current) {
        setOpeningKey(null);
      }
      setTimeout(() => {
        busyRef.current = false;
      }, REOPEN_GUARD_MS);
    }
  }, [isPro, openGate, paywallEnabled, refresh, sessionOwnerKey, spotlightRepository]);

  useEffect(() => {
    if (!takesBlockedChecks || !focused || !blockedCheck) {
      return;
    }
    const { owner, candidate, source } = blockedCheck;
    blockedCheck = null;
    if (owner !== sessionOwnerKey) {
      return;
    }
    if (isPro) {
      busyRef.current = false;
      void open(candidate, source);
    } else {
      waitingRef.current = { candidate, source, left: false };
      openGate('grading_candidate_check', fourthCheckPaywall(sessionOwnerKey));
    }
  }, [focused, isPro, open, openGate, sessionOwnerKey, takesBlockedChecks]);

  // Back from the paywall. Pro can arrive while it is still up, so wait until it has closed.
  useEffect(() => {
    const waiting = waitingRef.current;
    if (!waiting) {
      return;
    }
    if (!focused) {
      waiting.left = true;
    } else if (isPro) {
      waitingRef.current = null;
      busyRef.current = false;
      void open(waiting.candidate, waiting.source);
    } else if (waiting.left) {
      waitingRef.current = null;
    }
  }, [focused, isPro, open]);

  return { open, openingKey };
}
