import { useCallback, useEffect, useRef } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { useNeedsParentForPro } from '@/features/age/age-gate';
import { ParentApprovalScreen } from '@/features/age/screens/parent-approval-screen';
import { PaywallScreen } from '@/features/monetization/screens/paywall-screen';
import { parsePaywallHeadline, parsePaywallSource, useProEntitlement } from '@/features/monetization/use-pro-entitlement';

/**
 * `/pro?source=…&headline=…` — the Ekalight Pro paywall (slides up, closes with ✕).
 * It sits on top of the page that opened it, so closing (bought or not) uncovers that
 * page as it was left.
 * Only while the server's paywall flag is on: otherwise (a deep link, a stale
 * push) it closes again without showing anything.
 */
export default function ProPaywallRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string | string[]; headline?: string | string[] }>();
  const source = Array.isArray(params.source) ? params.source[0] : params.source;
  const needsParent = useNeedsParentForPro();
  const { answered, isPro, paywallEnabled } = useProEntitlement();
  const closed = answered && !paywallEnabled;

  // Once only: a second tap on ✕ while it slides away would also close the page underneath.
  const leavingRef = useRef(false);
  const leave = useCallback(() => {
    if (leavingRef.current) {
      return;
    }
    leavingRef.current = true;
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [router]);

  useEffect(() => {
    if (closed) {
      leave();
    }
  }, [closed, leave]);

  if (!paywallEnabled) {
    return null;
  }
  if (needsParent && !isPro) {
    return <ParentApprovalScreen onClose={leave} />;
  }
  return (
    <PaywallScreen
      headline={parsePaywallHeadline(params.headline)}
      onClose={leave}
      source={parsePaywallSource(source)}
    />
  );
}
