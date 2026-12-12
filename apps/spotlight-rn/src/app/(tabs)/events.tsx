import { Redirect } from 'expo-router';

import { EVENTS_REDIRECT_HREF } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';

/**
 * Events is a page of Social today (Home's EVENTS tab in the new layout), not
 * a bottom tab. This route stays so old `/events` links and pushes land there.
 */
export default function EventsRedirect() {
  return <Redirect href={(NEW_TAB_LAYOUT ? EVENTS_REDIRECT_HREF : '/social?tab=events') as never} />;
}
