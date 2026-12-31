import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { syncDmLimit } from '@/features/age/age-access-service';
import { requestAgeAccess, type AgeAccess } from '@/features/age/age-signals';
import { UnderAgeScreen } from '@/features/age/screens/under-age-screen';
import { PENDING_GUEST_USER_ID } from '@/features/auth/auth-models';
import { setPostHogCollectionAllowed } from '@/lib/observability/posthog';
import { useAuth } from '@/providers/auth-provider';

export const LIMITED_DM_MESSAGE = 'You can only message people you follow who follow you back.';

const AgeAccessContext = createContext<AgeAccess>('unknown');

export function useAgeAccess(): AgeAccess {
  return useContext(AgeAccessContext);
}

/**
 * Asks the App Store / Google Play for the person's age range once per launch, only where a law
 * requires it. Never holds the app back while waiting: no answer means no change.
 */
export function AgeGate({ children }: { children: ReactNode }) {
  const { currentUser } = useAuth();
  const [access, setAccess] = useState<AgeAccess>('unknown');
  const requestedRef = useRef(false);

  const check = useCallback(async () => {
    const next = await requestAgeAccess();
    // A failed re-check must not reopen the app for someone already blocked.
    setAccess((current) => (next === 'unknown' ? current : next));
  }, []);

  useEffect(() => {
    if (!requestedRef.current) {
      requestedRef.current = true;
      void check();
    }
  }, [check]);

  useEffect(() => {
    if (access !== 'unknown') {
      setPostHogCollectionAllowed(access !== 'blocked');
    }
  }, [access]);

  const userId = currentUser?.id === PENDING_GUEST_USER_ID ? null : currentUser?.id ?? null;
  useEffect(() => {
    if (userId) {
      void syncDmLimit(access);
    }
  }, [access, userId]);

  if (access === 'blocked') {
    return <UnderAgeScreen hasAccount={userId !== null} onCheckAgain={check} />;
  }

  return <AgeAccessContext.Provider value={access}>{children}</AgeAccessContext.Provider>;
}
