import { useCallback, type Dispatch, type SetStateAction } from 'react';

import type { FeedItem, FeedPost } from '@/features/social/social-service';
import { usePostDeletion } from '@/features/social/use-post-deletion';

/**
 * Delete-your-own-post and block-an-author for a list of FEED ROWS (posts and
 * reposts). Shared by Social FOR YOU and Home → Social.
 */
export function useFeedItemEditing(
  setItems: (action: SetStateAction<FeedItem[]>) => void,
  testID: string,
) {
  /*
    `usePostDeletion` speaks `FeedPost[]`; the list holds `FeedItem[]`. Rows are
    grouped by post id so the hook sees each post once; a delete removes every
    row for that post (original and reposts), and a failed delete is restored
    in the hook's order with its repost rows intact.
  */
  const setFeedPosts = useCallback<Dispatch<SetStateAction<FeedPost[]>>>((action) => {
    setItems((current) => {
      const rowsByPostId = new Map<string, FeedItem[]>();
      for (const item of current) {
        const rows = rowsByPostId.get(item.post.id);
        if (rows) {
          rows.push(item);
        } else {
          rowsByPostId.set(item.post.id, [item]);
        }
      }
      const posts = Array.from(rowsByPostId.values(), (rows) => rows[0].post);
      const next = typeof action === 'function' ? action(posts) : action;

      const rebuilt: FeedItem[] = [];
      for (const post of next) {
        const rows = rowsByPostId.get(post.id);
        if (rows) {
          rebuilt.push(...rows);
        } else {
          // Only a post the hook just restored — the viewer's own.
          rebuilt.push({
            key: `post:${post.id}`,
            post,
            repostedBy: null,
            repostedById: null,
            repostedAt: null,
            activityAt: post.createdAt,
          });
        }
      }
      return rebuilt;
    });
  }, [setItems]);

  // Blocking clears every row that person is in: their posts AND their reposts.
  const handleAuthorBlocked = useCallback((userId: string) => {
    setItems((current) => current.filter((item) => (
      item.post.authorId !== userId && item.repostedById !== userId
    )));
  }, [setItems]);

  const { requestDelete, confirmSheet } = usePostDeletion(setFeedPosts, {
    testID: `${testID}-delete-confirm`,
  });

  return { deleteConfirmSheet: confirmSheet, handleAuthorBlocked, requestDelete };
}
