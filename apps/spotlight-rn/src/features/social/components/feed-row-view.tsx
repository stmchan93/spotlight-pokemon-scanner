import { NewsArticleRow } from '@/features/social/components/news-article-row';
import { PostCard } from '@/features/social/components/post-card';
import { RepostAttribution } from '@/features/social/components/repost-attribution';
import type { ForYouRow } from '@/features/social/for-you-feed';
import type { NewsThread } from '@/features/social/news-thread-service';
import type { FeedPost, FeedPostAuthor } from '@/features/social/social-service';

/**
 * The name for the "<name> reposted" line, or null to let `RepostAttribution`
 * say "You reposted". Matched on HANDLE, the only identifier the author carries.
 */
export function reposterAttributionName(
  repostedBy: FeedPostAuthor,
  viewerHandle: string | null,
): string | null {
  const reposterHandle = repostedBy.handle?.trim();
  if (viewerHandle && reposterHandle && viewerHandle === reposterHandle) {
    return null;
  }
  return repostedBy.displayName?.trim() || (reposterHandle ? `@${reposterHandle}` : 'Someone');
}

export type FeedRowViewProps = {
  row: ForYouRow;
  accessToken: string | null;
  apiBaseUrl: string | null;
  viewerHandle: string | null;
  followedAuthorIds: ReadonlySet<string> | null;
  newsThread: NewsThread | null;
  newsLiked: boolean;
  newsReposted: boolean;
  onAuthorBlocked: (userId: string) => void;
  onFollowAuthor: (authorId: string) => void;
  onUnfollowAuthor: (authorId: string, displayName: string) => void;
  onPressCard: (cardId: string) => void;
  onRequestDelete: (post: FeedPost) => void;
  /** Home → SOCIAL styling: news rows (Figma 7127:4906) and full-bleed post photos (7127:4946). */
  homeFeed?: boolean;
  testID: string;
};

/** One feed row: a news story (lead art when it has an image) or a post with its repost line. */
export function FeedRowView({
  row,
  accessToken,
  apiBaseUrl,
  viewerHandle,
  followedAuthorIds,
  newsThread,
  newsLiked,
  newsReposted,
  onAuthorBlocked,
  onFollowAuthor,
  onUnfollowAuthor,
  onPressCard,
  onRequestDelete,
  homeFeed = false,
  testID,
}: FeedRowViewProps) {
  if (row.kind === 'news') {
    // Figma 6642:10973 / 6642:11002: a story with art gets the large image.
    return (
      <NewsArticleRow
        homeFeed={homeFeed}
        item={row.news}
        lead={Boolean(row.news.imageUrl)}
        liked={newsLiked}
        reposted={newsReposted}
        testID={`${testID}-news-${row.news.id}`}
        thread={newsThread}
      />
    );
  }
  return (
    <>
      {/* Without this line a reposted row reads as though the reposter wrote it. */}
      {row.item.repostedBy ? (
        <RepostAttribution
          name={reposterAttributionName(row.item.repostedBy, viewerHandle)}
          testID={`${testID}-repost-attribution`}
        />
      ) : null}
      <PostCard
        accessToken={accessToken}
        apiBaseUrl={apiBaseUrl}
        feedLayout={homeFeed}
        isFollowingAuthor={followedAuthorIds ? followedAuthorIds.has(row.item.post.authorId) : null}
        onAuthorBlocked={onAuthorBlocked}
        onFollowAuthor={onFollowAuthor}
        onUnfollowAuthor={onUnfollowAuthor}
        onPressCard={onPressCard}
        onRequestDelete={onRequestDelete}
        post={row.item.post}
        testID={`${testID}-post`}
      />
    </>
  );
}
