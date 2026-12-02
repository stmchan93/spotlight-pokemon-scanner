import { useCallback } from 'react';
import { Pressable } from 'react-native';
import { useRouter } from 'expo-router';

import { Text, useSpotlightTheme } from '@spotlight/design-system';

import { usePostEventLabel } from '@/features/events/hooks/use-post-event-label';

type PostEventBadgeProps = {
  eventId: string;
  testID?: string;
};

/** "📍 Spotlight Ontario" — the show title only, never a table. */
export function formatPostEventBadge(showTitle: string | null): string {
  return `📍 ${showTitle ?? 'Card show'}`;
}

/** A post's show tag; taps through to the show. */
export function PostEventBadge({ eventId, testID = 'post-event-badge' }: PostEventBadgeProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { showTitle } = usePostEventLabel(eventId);

  const open = useCallback(() => {
    router.push(`/events/${encodeURIComponent(eventId)}` as never);
  }, [eventId, router]);

  return (
    <Pressable accessibilityRole="link" hitSlop={6} onPress={open} testID={testID}>
      <Text numberOfLines={1} style={[theme.typography.captionMedium, { color: theme.colors.gray700 }]}>
        {formatPostEventBadge(showTitle)}
      </Text>
    </Pressable>
  );
}
