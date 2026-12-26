import { Redirect } from 'expo-router';

import { EVENTS_REDIRECT_HREF } from '@/lib/home-tab';

/**
 * Events is Home's CARD SHOWS tab, not a bottom tab. This route stays so old
 * `/events` links and pushes land there.
 */
export default function EventsRedirect() {
  return <Redirect href={EVENTS_REDIRECT_HREF as never} />;
}
