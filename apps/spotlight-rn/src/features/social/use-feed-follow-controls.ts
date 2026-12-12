import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { fetchFollowing, followUser, unfollowUser } from '@/features/profile/profile-service';
import { useAuth } from '@/providers/auth-provider';

/**
 * How many of the viewer's followees to read for the feed's follow controls.
 * A feed page shows a couple of dozen authors; anyone following past this many
 * people simply sees "Follow" on a row they already follow, and pressing it is
 * a no-op upsert rather than a wrong write.
 */
const FOLLOW_SET_LIMIT = 500;

/**
 * The feed's Follow / Following controls (Social FOR YOU and Home → Social).
 *
 * The follow set is read ONCE for the whole feed, not per card. `null` means
 * "not read yet" (or signed out), which keeps the control off the screen until
 * it can say which state it is in.
 */
export function useFeedFollowControls() {
  const { applyFollowingDelta, currentUser } = useAuth();
  const [followedAuthorIds, setFollowedAuthorIds] = useState<Set<string> | null>(null);

  useEffect(() => {
    const viewerId = currentUser?.id;
    if (!viewerId) {
      setFollowedAuthorIds(null);
      return undefined;
    }
    let cancelled = false;
    void fetchFollowing(viewerId, FOLLOW_SET_LIMIT).then((profiles) => {
      if (!cancelled) {
        setFollowedAuthorIds(new Set(profiles.map((profile) => profile.userID)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Follow: optimistic, put back if the write fails.
  const handleFollowAuthor = useCallback((authorId: string) => {
    if (!authorId) {
      return;
    }
    setFollowedAuthorIds((current) => {
      const next = new Set(current ?? []);
      next.add(authorId);
      return next;
    });
    // Your own "Following" count moves with the tap, as on a profile page.
    applyFollowingDelta(1);
    void followUser(authorId).then((ok) => {
      if (ok) {
        return;
      }
      applyFollowingDelta(-1);
      setFollowedAuthorIds((current) => {
        if (!current) {
          return current;
        }
        const next = new Set(current);
        next.delete(authorId);
        return next;
      });
    });
  }, [applyFollowingDelta]);

  // Unfollow (owner, 2026-11-22): confirmed first, then optimistic.
  const handleUnfollowAuthor = useCallback((authorId: string, displayName: string) => {
    if (!authorId) {
      return;
    }
    const unfollow = () => {
      setFollowedAuthorIds((current) => {
        if (!current) {
          return current;
        }
        const next = new Set(current);
        next.delete(authorId);
        return next;
      });
      applyFollowingDelta(-1);
      void unfollowUser(authorId).then((ok) => {
        if (ok) {
          return;
        }
        applyFollowingDelta(1);
        setFollowedAuthorIds((current) => new Set(current ?? []).add(authorId));
      });
    };
    Alert.alert(`Unfollow ${displayName}?`, undefined, [
      { style: 'cancel', text: 'Cancel' },
      { onPress: unfollow, style: 'destructive', text: 'Unfollow' },
    ]);
  }, [applyFollowingDelta]);

  return { followedAuthorIds, handleFollowAuthor, handleUnfollowAuthor };
}
