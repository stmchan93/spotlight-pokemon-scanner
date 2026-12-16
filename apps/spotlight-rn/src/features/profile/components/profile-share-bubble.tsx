import { ShareIos } from 'iconoir-react-native';
import { useCallback } from 'react';
import { Platform, Share } from 'react-native';

import {
  GlassNavBubble,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { buildProfileShareContent, buildPublicProfileUrl } from '@/features/profile/profile-share';

type ProfileShareBubbleProps = {
  displayName?: string | null;
  handle?: string | null;
  testID?: string;
};

/**
 * "Share profile" — the frosted bubble in your own profile's top bar. Opens the
 * OS share sheet with your public collection link (`profile-share.ts`): a page
 * anyone can open in a browser, and that opens the app for anyone who has it.
 *
 * Renders nothing until you have a claimed @handle: the public page is keyed
 * by handle, and a share with no link is not worth a button.
 */
export function ProfileShareBubble({ displayName, handle, testID = 'profile-share' }: ProfileShareBubbleProps) {
  const theme = useSpotlightTheme();
  const content = buildProfileShareContent({ displayName, handle }, { platform: Platform.OS });
  const hasLink = Boolean(content && buildPublicProfileUrl(handle));

  const handlePress = useCallback(() => {
    if (!content) {
      return;
    }
    void Share.share(content).catch(() => undefined);
  }, [content]);

  if (!hasLink) {
    return null;
  }

  return (
    <GlassNavBubble
      accessibilityLabel="Share profile"
      material="frost"
      onPress={handlePress}
      size="medium"
      surface="onLight"
      testID={testID}
    >
      <ShareIos
        color={theme.colors.gray900}
        height={glassNavBubbleGlyphSize}
        strokeWidth={glassNavBubbleGlyphStrokeWidth}
        width={glassNavBubbleGlyphSize}
      />
    </GlassNavBubble>
  );
}
