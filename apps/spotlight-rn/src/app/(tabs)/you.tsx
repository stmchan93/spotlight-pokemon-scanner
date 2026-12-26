import { Redirect } from 'expo-router';

import { PROFILE_HREF } from '@/lib/home-tab';

/**
 * `/you` means "my collection", which is PROFILE. It was the collection's real
 * route for a stretch, and both deep links and in-app navigation (tapping your
 * own name in the feed) still reach for it.
 */
export default function YouRedirect() {
  return <Redirect href={PROFILE_HREF as never} />;
}
