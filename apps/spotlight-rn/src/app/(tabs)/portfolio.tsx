import { Redirect } from 'expo-router';

import { PROFILE_HREF } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';

/**
 * Kept so existing `/portfolio` links and deep links still land on the
 * collection. It points at `/` again — the collection went back to the tabs
 * root when the feed moved to `/social`.
 */
export default function PortfolioRedirect() {
  // The collection is PROFILE in the new tab layout.
  return <Redirect href={(NEW_TAB_LAYOUT ? PROFILE_HREF : '/') as never} />;
}
