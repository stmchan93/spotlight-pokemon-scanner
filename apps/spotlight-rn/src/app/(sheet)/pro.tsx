import { useLocalSearchParams, useRouter } from 'expo-router';

import { PaywallScreen } from '@/features/monetization/screens/paywall-screen';
import { parsePaywallSource } from '@/features/monetization/use-pro-entitlement';

/** `/pro?source=…` — the Ekalight Pro paywall (slides up, closes with ✕). */
export default function ProPaywallRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string | string[] }>();
  const source = Array.isArray(params.source) ? params.source[0] : params.source;
  return <PaywallScreen onClose={() => router.back()} source={parsePaywallSource(source)} />;
}
