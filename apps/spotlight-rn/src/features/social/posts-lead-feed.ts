import type { NewsItem } from '@spotlight/api-client';

import type { ForYouRow, MixedFeedSource, MixedFeedSources } from '@/features/social/for-you-feed';
import type { FeedItem } from '@/features/social/social-service';

/**
 * Home → Social's feed order (plan 2026-12-02, "Mixing rule"): POSTS LEAD.
 *
 * - Posts newest first; posts from people you follow are boosted a little
 *   (scored as if `FOLLOWED_AUTHOR_BOOST_MS` newer), not limited to today.
 * - One news story after every `NEWS_EVERY_N_POSTS` posts — never two in a row
 *   while posts remain.
 * - Once posts run out, news only.
 * - A story appears once (by article URL, which also catches reposted news).
 *
 * STABLE UNDER PAGING. The list only ever grows at the bottom: a post is shown
 * only when no unread post could outrank it, and a due news slot that has no
 * loaded story yet ends the list there until news pages in (`needs`).
 */

/** The one ratio setting: a news story after every N posts. */
export const NEWS_EVERY_N_POSTS = 3;

/** How much newer a followed person's post counts as, for ordering only. */
export const FOLLOWED_AUTHOR_BOOST_MS = 3 * 60 * 60 * 1000;

export type PostsLeadSources = MixedFeedSources & {
  /** People the viewer follows, snapshotted at load so rows never reshuffle mid-scroll. */
  boostedAuthorIds?: ReadonlySet<string> | null;
};

export type PostsLeadOptions = {
  newsEvery?: number;
  boostMs?: number;
};

export type PostsLeadPlan = {
  rows: ForYouRow[];
  /** Sources to page so the list can grow; empty when everything is shown. */
  needs: MixedFeedSource[];
};

function timeOf(iso: string | null | undefined): number {
  const parsed = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function isBoosted(item: FeedItem, boosted: ReadonlySet<string> | null | undefined): boolean {
  if (!boosted || boosted.size === 0) {
    return false;
  }
  return boosted.has(item.post.authorId) || (item.repostedById != null && boosted.has(item.repostedById));
}

export function planPostsLeadFeed(
  sources: PostsLeadSources,
  { newsEvery = NEWS_EVERY_N_POSTS, boostMs = FOLLOWED_AUTHOR_BOOST_MS }: PostsLeadOptions = {},
): PostsLeadPlan {
  const every = Math.max(1, Math.floor(newsEvery));
  const boosted = sources.boostedAuthorIds;
  const boostWindow = boosted && boosted.size > 0 ? boostMs : 0;

  // Posts: de-dupe by key, score, cut where an unread post could still outrank.
  const seenPostKeys = new Set<string>();
  const scored: { item: FeedItem; at: number; score: number }[] = [];
  for (const item of sources.posts) {
    if (seenPostKeys.has(item.key)) {
      continue;
    }
    seenPostKeys.add(item.key);
    const at = timeOf(item.activityAt);
    scored.push({ item, at, score: at + (isBoosted(item, boosted) ? boostMs : 0) });
  }
  let visiblePosts = scored;
  if (!sources.postsDone) {
    // Unread posts are older than the oldest loaded one, so they score below
    // floor + boost; anything at or above that is safe to show now.
    const floor = scored.length > 0 ? Math.min(...scored.map((entry) => entry.at)) : Infinity;
    const cut = floor + boostWindow;
    visiblePosts = scored.filter((entry) => entry.score >= cut);
  }
  // Stable sort keeps the server's order on ties.
  visiblePosts = [...visiblePosts].sort((a, b) => b.score - a.score);

  const rows: ForYouRow[] = [];
  const seenArticles = new Set<string>();
  const seenNewsIds = new Set<string>();
  let newsIndex = 0;

  /** Appends the next unseen story: 'added', 'none' (news exhausted) or 'wait' (page news first). */
  const takeNews = (): 'added' | 'none' | 'wait' => {
    while (newsIndex < sources.news.length) {
      const news: NewsItem = sources.news[newsIndex];
      newsIndex += 1;
      const url = news.url || null;
      if (seenNewsIds.has(news.id) || (url && seenArticles.has(url))) {
        continue;
      }
      seenNewsIds.add(news.id);
      if (url) {
        seenArticles.add(url);
      }
      rows.push({ kind: 'news', key: `news:${news.id}`, at: timeOf(news.publishedAt), news });
      return 'added';
    }
    return sources.newsDone ? 'none' : 'wait';
  };

  let postsSinceNews = 0;
  let newsExhausted = false;
  for (const { item, at } of visiblePosts) {
    if (postsSinceNews >= every && !newsExhausted) {
      const result = takeNews();
      if (result === 'wait') {
        return { rows, needs: ['news'] };
      }
      newsExhausted = result === 'none';
      postsSinceNews = 0;
    }
    const url = item.post.news?.url || null;
    if (url && seenArticles.has(url)) {
      continue;
    }
    if (url) {
      seenArticles.add(url);
    }
    rows.push({ kind: 'post', key: item.key, at, item });
    postsSinceNews += 1;
  }

  if (!sources.postsDone) {
    // Fill a slot that is already due so the next post page appends after it.
    if (postsSinceNews >= every && !newsExhausted && takeNews() === 'wait') {
      return { rows, needs: ['news', 'posts'] };
    }
    return { rows, needs: ['posts'] };
  }

  // Posts exhausted: news only.
  while (!newsExhausted) {
    const result = takeNews();
    if (result === 'wait') {
      return { rows, needs: ['news'] };
    }
    newsExhausted = result === 'none';
  }
  return { rows, needs: [] };
}
