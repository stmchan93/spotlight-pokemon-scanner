import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import type { SpotlightEventMapVendor } from '@spotlight/api-client';
import { Button, radii, spacing, Text, useSpotlightTheme } from '@spotlight/design-system';

import { useGuestGate } from '@/features/auth/use-guest-gate';
import { recordBoothEvent, type BoothClaim, type BoothPost } from '@/features/events/booth-service';
import { followUser, isFollowing, unfollowUser } from '@/features/profile/profile-service';
import { PostImage, postMediaUrl } from '@/features/social/components/post-card';
import { findOrCreateDm } from '@/features/social/dm-service';
import { profileRouteSlug } from '@/features/social/profile-link';
import { resolveRepositoryBaseUrl } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

const THUMB_WIDTH = 48;
const MAX_THUMBS = 10;

type BoothVendorPanelProps = {
  eventId: string;
  vendor: SpotlightEventMapVendor;
  claim: BoothClaim | null;
  myUserId: string | null;
  posts: readonly BoothPost[];
};

/**
 * The booth half of the vendor card: an existing holder (so attendees can
 * message or follow them) and the photo strip. Claiming, and every
 * claimer-only control, was removed from the app (owner, 2026-12-01); your own
 * old claim shows nothing.
 */
export function BoothVendorPanel({ eventId, vendor, claim, myUserId, posts }: BoothVendorPanelProps) {
  const mine = claim != null && myUserId != null && claim.userId === myUserId;
  return (
    <View style={styles.panel} testID="booth-panel">
      {claim == null || mine ? null : <ClaimedRows claim={claim} eventId={eventId} vendor={vendor} />}
      <BoothPhotoStrip eventId={eventId} posts={posts} vendorId={vendor.id} />
    </View>
  );
}

/**
 * Opens (or creates) a DM with whoever holds a booth, counting a message start.
 * Shared by the vendor card and the story viewer; callers guest-gate it.
 */
export function useBoothMessage(eventId: string, vendor: Pick<SpotlightEventMapVendor, 'id' | 'name'>) {
  const router = useRouter();
  const pending = useRef(false);
  return useCallback(
    (userId: string, handle: string | null) => {
      if (pending.current) {
        return;
      }
      pending.current = true;
      recordBoothEvent(eventId, vendor.id, 'message_start');
      void findOrCreateDm(userId).then((conversationId) => {
        pending.current = false;
        if (!conversationId) {
          Alert.alert('Couldn’t open a message', 'Please try again.');
          return;
        }
        // Typed routes lag new routes; same cast as the profile screen.
        router.push({
          pathname: '/messages/[conversationId]',
          params: { conversationId, name: handle ? `@${handle}` : vendor.name },
        } as never);
      });
    },
    [eventId, router, vendor.id, vendor.name],
  );
}

function ClaimedRows({ claim, eventId, vendor }: { claim: BoothClaim; eventId: string; vendor: SpotlightEventMapVendor }) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { gate } = useGuestGate();
  const { applyFollowingDelta } = useAuth();
  const [following, setFollowing] = useState<boolean | null>(null);
  const slug = profileRouteSlug(claim.handle, claim.userId);
  const holderLabel = claim.handle ? `@${claim.handle}` : 'Booth owner';

  useEffect(() => {
    let active = true;
    setFollowing(null);
    void isFollowing(claim.userId).then((value) => {
      if (active) {
        setFollowing(value);
      }
    });
    return () => {
      active = false;
    };
  }, [claim.userId]);

  const openProfile = useCallback(() => {
    if (slug) {
      router.push(`/u/${slug}` as never);
    }
  }, [router, slug]);

  const startMessage = useBoothMessage(eventId, vendor);
  const message = useCallback(() => startMessage(claim.userId, claim.handle), [claim.handle, claim.userId, startMessage]);

  const toggleFollow = useCallback(() => {
    if (following == null) {
      return;
    }
    const next = !following;
    // Optimistic, reverted on failure, as on profiles.
    setFollowing(next);
    applyFollowingDelta?.(next ? 1 : -1);
    void (next ? followUser(claim.userId) : unfollowUser(claim.userId)).then((ok) => {
      if (!ok) {
        setFollowing(!next);
        applyFollowingDelta?.(next ? -1 : 1);
      }
    });
  }, [applyFollowingDelta, claim.userId, following]);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="link"
        disabled={!slug}
        hitSlop={spacing.xxxs}
        onPress={gate(openProfile)}
        style={styles.grow}
        testID="booth-holder"
      >
        <Text numberOfLines={1} style={[theme.typography.label, { color: theme.colors.purple500 }]}>
          {holderLabel}
        </Text>
      </Pressable>
      <Button
        label="Message"
        labelStyleVariant="label"
        onPress={gate(message)}
        shape="rounded"
        size="xs"
        testID="booth-message"
        variant="primary"
      />
      <Button
        disabled={following == null}
        label={following ? 'Following' : 'Follow'}
        labelStyleVariant="label"
        onPress={gate(toggleFollow)}
        shape="rounded"
        size="xs"
        testID="booth-follow"
        variant="secondary"
      />
    </View>
  );
}

/** Thumbnails of this vendor's booth posts; tap opens the post. */
function BoothPhotoStrip({ eventId, posts, vendorId }: { eventId: string; posts: readonly BoothPost[]; vendorId: string }) {
  const router = useRouter();
  const { gate } = useGuestGate();
  const { accessToken, currentUser } = useAuth();
  const apiBaseUrl = resolveRepositoryBaseUrl();
  const withPhotos = posts.filter((post) => post.media.length > 0).slice(0, MAX_THUMBS);
  // Post images are private until approved and only stream with a bearer token.
  if (!apiBaseUrl || !accessToken || withPhotos.length === 0) {
    return null;
  }
  return (
    <ScrollView
      contentContainerStyle={styles.strip}
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="booth-strip"
    >
      {withPhotos.map((post) => {
        const media = post.media[0];
        return (
          <Pressable
            accessibilityLabel="Open booth post"
            accessibilityRole="button"
            key={post.id}
            onPress={gate(() => {
              recordBoothEvent(eventId, vendorId, 'post_view');
              router.push(`/post/${post.id}` as never);
            })}
            style={styles.thumb}
            testID={`booth-strip-${post.id}`}
          >
            <PostImage
              accessToken={accessToken}
              compact
              media={media}
              style={styles.thumbImage}
              uri={postMediaUrl(apiBaseUrl, media.id, { displayWidth: THUMB_WIDTH })}
              viewerIsAuthor={currentUser?.id === post.authorId}
            />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: spacing.xxs,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  grow: {
    flex: 1,
  },
  strip: {
    gap: spacing.xxs,
  },
  thumb: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    overflow: 'hidden',
    width: THUMB_WIDTH,
  },
  thumbImage: {
    width: THUMB_WIDTH,
  },
});
