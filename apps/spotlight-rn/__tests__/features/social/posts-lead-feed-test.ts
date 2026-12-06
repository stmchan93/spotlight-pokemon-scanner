import type { NewsItem } from '@spotlight/api-client';

import {
  FOLLOWED_AUTHOR_BOOST_MS,
  NEWS_EVERY_N_POSTS,
  planPostsLeadFeed,
  type PostsLeadSources,
} from '@/features/social/posts-lead-feed';
import type { FeedItem, FeedPost } from '@/features/social/social-service';

const HOUR = 60 * 60 * 1000;
const BASE = Date.parse('2026-05-10T00:00:00Z');
const iso = (hoursAgo: number) => new Date(BASE - hoursAgo * HOUR).toISOString();

function post(id: string, hoursAgo: number, extra: Partial<FeedItem> = {}, news?: FeedPost['news']): FeedItem {
  const at = iso(hoursAgo);
  const body: FeedPost = {
    id,
    authorId: `author-${id}`,
    author: null,
    body: id,
    cardId: null,
    likeCount: 0,
    commentCount: 0,
    repostCount: 0,
    createdAt: at,
    media: [],
    ...(news ? { news } : {}),
  };
  return { key: `post:${id}`, post: body, repostedBy: null, repostedById: null, repostedAt: null, activityAt: at, ...extra };
}

function story(id: string, hoursAgo: number, url = `https://news.test/${id}`): NewsItem {
  return {
    id,
    kind: 'news',
    source: 'Polygon',
    title: id,
    url,
    imageUrl: null,
    publishedAt: iso(hoursAgo),
    game: null,
    setId: null,
    cardIds: [],
    tags: [],
    video: null,
  };
}

function sources(overrides: Partial<PostsLeadSources>): PostsLeadSources {
  return { posts: [], postsDone: true, news: [], newsDone: true, ...overrides };
}

const keys = (input: PostsLeadSources) => planPostsLeadFeed(input).rows.map((row) => row.key);
const posts = (n: number) => Array.from({ length: n }, (_, i) => post(`p${i + 1}`, i + 1));
const stories = (n: number) => Array.from({ length: n }, (_, i) => story(`n${i + 1}`, i + 1));

describe('posts-lead feed', () => {
  it('ratio is one exported setting: a story after every 3 posts', () => {
    expect(NEWS_EVERY_N_POSTS).toBe(3);
    expect(keys(sources({ posts: posts(7), news: stories(5) }))).toEqual([
      'post:p1', 'post:p2', 'post:p3', 'news:n1',
      'post:p4', 'post:p5', 'post:p6', 'news:n2',
      'post:p7',
      // posts exhausted → news only
      'news:n3', 'news:n4', 'news:n5',
    ]);
  });

  it('honours a different ratio when passed', () => {
    const rows = planPostsLeadFeed(sources({ posts: posts(4), news: stories(1) }), { newsEvery: 2 }).rows;
    expect(rows.map((row) => row.key)).toEqual(['post:p1', 'post:p2', 'news:n1', 'post:p3', 'post:p4']);
  });

  it('posts lead even when news is newer, and never shows two stories in a row while posts remain', () => {
    const rows = planPostsLeadFeed(sources({
      posts: posts(9),
      news: [story('fresh1', 0), story('fresh2', 0.5), story('fresh3', 0.7)],
    })).rows;
    expect(rows[0].kind).toBe('post');
    const lastPost = rows.map((row) => row.kind).lastIndexOf('post');
    for (let i = 1; i <= lastPost; i += 1) {
      expect(rows[i].kind === 'news' && rows[i - 1].kind === 'news').toBe(false);
    }
  });

  it('is not limited to today: week-old posts still lead', () => {
    expect(keys(sources({ posts: [post('old', 24 * 7)], news: [story('n1', 0)] }))).toEqual([
      'post:old',
      'news:n1',
    ]);
  });

  it('shows news only when there are no posts', () => {
    expect(keys(sources({ news: stories(2) }))).toEqual(['news:n1', 'news:n2']);
  });

  it('boosts followed people a little, not past much newer posts', () => {
    const input = sources({
      posts: [post('a', 1), post('b', 2), post('followed', 3), post('older', 10)],
      boostedAuthorIds: new Set(['author-followed']),
    });
    // 3h old + 3h boost ties "now"; it passes the 1h and 2h posts.
    expect(planPostsLeadFeed(input).rows[0].key).toBe('post:followed');
    // A day-old followed post stays below fresh posts.
    const farInput = sources({
      posts: [post('a', 1), post('followed', 24)],
      boostedAuthorIds: new Set(['author-followed']),
    });
    expect(keys(farInput)).toEqual(['post:a', 'post:followed']);
    expect(FOLLOWED_AUTHOR_BOOST_MS).toBe(3 * HOUR);
  });

  it('boosts a repost by someone you follow', () => {
    const input = sources({
      posts: [post('a', 1), post('rp', 2, { key: 'repost:rp', repostedById: 'friend' })],
      boostedAuthorIds: new Set(['friend']),
    });
    expect(keys(input)).toEqual(['repost:rp', 'post:a']);
  });

  describe('de-dup', () => {
    it('shows a story once when someone reposted it (first in display order wins)', () => {
      const url = 'https://news.test/shared';
      const repost = post('thread', 1, { key: 'repost:thread' }, { url, source: 'Polygon', imageUrl: null });
      const rows = keys(sources({
        posts: [repost, post('p2', 2), post('p3', 3)],
        news: [story('dup', 0, url), story('n2', 1)],
      }));
      expect(rows).toEqual(['repost:thread', 'post:p2', 'post:p3', 'news:n2']);
    });

    it('drops repeated story ids and repeated post keys across pages', () => {
      const rows = keys(sources({
        posts: [post('p1', 1), post('p1', 1)],
        news: [story('n1', 1), story('n1', 1), story('n2', 2)],
      }));
      expect(rows).toEqual(['post:p1', 'news:n1', 'news:n2']);
    });
  });

  describe('paging', () => {
    it('asks for posts when more can be read, and holds the news tail until then', () => {
      const plan = planPostsLeadFeed(sources({ posts: posts(2), postsDone: false, news: stories(3), newsDone: true }));
      expect(plan.rows.map((row) => row.key)).toEqual(['post:p1', 'post:p2']);
      expect(plan.needs).toEqual(['posts']);
    });

    it('stops at a due slot and asks for news when the loaded stories ran out', () => {
      const plan = planPostsLeadFeed(sources({ posts: posts(5), news: [], newsDone: false }));
      expect(plan.rows.map((row) => row.key)).toEqual(['post:p1', 'post:p2', 'post:p3']);
      expect(plan.needs).toEqual(['news']);
    });

    it('keeps going without news once news is exhausted', () => {
      expect(keys(sources({ posts: posts(5), news: stories(1) }))).toEqual([
        'post:p1', 'post:p2', 'post:p3', 'news:n1', 'post:p4', 'post:p5',
      ]);
    });

    it('asks for news in the tail once posts are done', () => {
      const plan = planPostsLeadFeed(sources({ posts: posts(1), news: stories(1), newsDone: false }));
      expect(plan.rows.map((row) => row.key)).toEqual(['post:p1', 'news:n1']);
      expect(plan.needs).toEqual(['news']);
    });

    it('only appends when the next page lands (earlier rows never move)', () => {
      const all = posts(8);
      const first = planPostsLeadFeed(sources({
        posts: all.slice(0, 4), postsDone: false, news: stories(2), newsDone: false,
      })).rows.map((row) => row.key);
      const second = planPostsLeadFeed(sources({
        posts: all, postsDone: true, news: stories(4), newsDone: true,
      })).rows.map((row) => row.key);
      expect(second.slice(0, first.length)).toEqual(first);
      expect(planPostsLeadFeed(sources({ posts: [], postsDone: true, news: [], newsDone: true })).needs).toEqual([]);
    });

    it('with a boost, holds back posts an unread followed post could still outrank', () => {
      const boosted = new Set(['author-maybe-next-page']);
      const page = sources({
        posts: [post('a', 1), post('b', 5), post('c', 6)],
        postsDone: false,
        boostedAuthorIds: boosted,
      });
      // Floor is 6h ago; an unread followed post (<6h ago + 3h boost) could pass anything older than 3h.
      const plan = planPostsLeadFeed(page);
      expect(plan.rows.map((row) => row.key)).toEqual(['post:a']);
      expect(plan.needs).toEqual(['posts']);
      // Next page brings a followed post 7h old → scores 4h; it lands after a, before b and c.
      const next = planPostsLeadFeed({
        ...page,
        posts: [...page.posts, post('maybe-next-page', 7)],
        postsDone: true,
      });
      expect(next.rows.map((row) => row.key)).toEqual(['post:a', 'post:maybe-next-page', 'post:b', 'post:c']);
    });
  });
});
