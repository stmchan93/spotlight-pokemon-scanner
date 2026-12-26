import { Redirect } from 'expo-router';

import { PROFILE_HREF } from '@/lib/home-tab';

/**
 * Kept so existing `/portfolio` links and deep links still land on the
 * collection, which is PROFILE.
 */
export default function PortfolioRedirect() {
  return <Redirect href={PROFILE_HREF as never} />;
}
