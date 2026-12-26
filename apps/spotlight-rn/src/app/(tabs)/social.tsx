import { Redirect, useLocalSearchParams } from 'expo-router';

import { socialRedirectHref } from '@/lib/home-tab';

/**
 * Social is not a tab: its feed and Events are Home tabs, YOUR POSTS is
 * PROFILE's Post tab (see `socialRedirectHref`). This route stays so old
 * `/social[?tab=…]` links and pushes land there.
 */
export default function SocialRedirect() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return <Redirect href={socialRedirectHref(tab) as never} />;
}
