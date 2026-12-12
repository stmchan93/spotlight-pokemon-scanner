import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { PaywallScreen } from '@/features/monetization/screens/paywall-screen';
import { parsePaywallSource, useProEntitlement } from '@/features/monetization/use-pro-entitlement';

/**
 * `/pro?source=…` — the Ekalight Pro paywall (slides up, closes with ✕).
 * Only while the server's paywall flag is on: otherwise (a deep link, a stale
 * push) it closes again without showing anything.
 */
export default function ProPaywallRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string | string[] }>();
  const source = Array.isArray(params.source) ? params.source[0] : params.source;
  const { answered, paywallEnabled } = useProEntitlement();
  const closed = answered && !paywallEnabled;

  useEffect(() => {
    if (!closed) {
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [closed, router]);

  if (!paywallEnabled) {
    return null;
  }
  return <PaywallScreen onClose={() => router.back()} source={parsePaywallSource(source)} />;
}
