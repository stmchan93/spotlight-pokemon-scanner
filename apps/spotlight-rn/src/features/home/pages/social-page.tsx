import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import type { NewsFeed, NewsItem } from '@spotlight/api-client';
import { layout, StateCard, useSpotlightTheme } from '@spotlight/design-system';

import { useScrollToTopOnTabReselect } from '@/components/tab-pager/use-tab-reselect';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { ComposePostRow } from '@/features/social/components/compose-post-row';
import { FeedRowView } from '@/features/social/components/feed-row-view';
import type { ForYouRow, MixedFeedSource, MixedFeedSources } from '@/features/social/for-you-feed';
import { planPostsLeadFeed } from '@/features/social/posts-lead-feed';
import { FEED_STALE_AFTER_MS } from '@/features/social/screens/feed-screen';
import { getFeedRefreshVersion } from '@/features/social/screens/new-post-screen';
import { type FeedItem, fetchGlobalFeedItems } from '@/features/social/social-service';
import { useFeedFollowControls } from '@/features/social/use-feed-follow-controls';
import { useFeedItemEditing } from '@/features/social/use-feed-item-editing';
import { useNewsReactions } from '@/features/social/use-news-reactions';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import { resolveRepositoryBaseUrl, useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

const PAGE_SIZE = 20;
/** Articles per news read; the API caps a page at 50. */
const NEWS_PAGE_SIZE = 20;
/** Source reads one load may chain while the visible list has not grown enough. */
const MAX_ADVANCE_ROUNDS = 4;
/** The first load keeps reading until about a screenful is visible. */
const FIRST_LOAD_MIN_ROWS = 8;

type FeedStatus = 'loading' | 'ready' | 'error';

export type SocialFeedState = MixedFeedSources & {
  posts: FeedItem[];
  news: NewsItem[];
  newsCursor: string | null;
};

const EMPTY_FEED: SocialFeedState = {
  posts: [],
  postsDone: true,
  news: [],
  newsDone: true,
  newsCursor: null,
};

export type SocialFeedReaders = {
  readPosts: (before?: string) => Promise<FeedItem[]>;
  readNews: (cursor: string | null) => Promise<NewsFeed | null>;
};

/** Reads the next page of each needed source; a failing source is marked done. */
async function advanceSources(
  state: SocialFeedState,
  needs: readonly MixedFeedSource[],
  readers: SocialFeedReaders,
): Promise<SocialFeedState> {
  const next: SocialFeedState = { ...state };
  await Promise.all(needs.map(async (which) => {
    if (which === 'posts') {
      // Cursor = the last row's ACTIVITY time (a repost sorts on when it was reposted).
      const cursor = state.posts[state.posts.length - 1]?.activityAt;
      try {
        const page = cursor ? await readers.readPosts(cursor) : [];
        const seen = new Set(state.posts.map((item) => item.key));
        next.posts = [...state.posts, ...page.filter((item) => !seen.has(item.key))];
        next.postsDone = page.length < PAGE_SIZE;
      } catch {
        next.postsDone = true;
      }
      return;
    }
    try {
      const page = state.newsCursor ? await readers.readNews(state.newsCursor) : null;
      const items = page?.items ?? [];
      const seen = new Set(state.news.map((item) => item.id));
      next.news = [...state.news, ...items.filter((item) => !seen.has(item.id))];
      next.newsCursor = page?.nextCursor ?? null;
      next.newsDone = items.length === 0 || !page?.nextCursor;
    } catch {
      next.newsDone = true;
    }
  }));
  return next;
}

/**
 * Reads pages until the visible list reaches `target` rows (or nothing more is
 * needed). Returns null when `isStale()` says a newer load took over.
 */
async function growFeed(
  state: SocialFeedState,
  boost: ReadonlySet<string> | null,
  readers: SocialFeedReaders,
  target: number,
  isStale: () => boolean,
): Promise<SocialFeedState | null> {
  let working = state;
  for (let round = 0; round < MAX_ADVANCE_ROUNDS; round += 1) {
    const plan = planPostsLeadFeed({ ...working, boostedAuthorIds: boost });
    if (plan.needs.length === 0 || plan.rows.length >= target) {
      break;
    }
    working = await advanceSources(working, plan.needs, readers);
    if (isStale()) {
      return null;
    }
  }
  return working;
}

/**
 * Home → Social (Figma 7127:4906): everyone's posts with news mixed in by the
 * posts-lead rule (`posts-lead-feed.ts`), headed by the "WHATS ON YOUR MIND?"
 * composer row for signed-in users. No header or tabs here — the Home
 * container draws those.
 */
export function SocialPage({ testID = 'home-social' }: { testID?: string }) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { accessToken, currentUser } = useAuth();
  const { isGuest } = useGuestGate();
  const { spotlightRepository } = useAppServices();
  const apiBaseUrl = resolveRepositoryBaseUrl();
  const listRef = useRef<FlatList<ForYouRow>>(null);
  useScrollToTopOnTabReselect(listRef);
  const viewerHandle = currentUser?.handle?.trim() ?? null;
  const signedIn = Boolean(currentUser?.id) && !isGuest;

  const { followedAuthorIds, handleFollowAuthor, handleUnfollowAuthor } = useFeedFollowControls();
  const followedRef = useRef(followedAuthorIds);
  followedRef.current = followedAuthorIds;
  // Boost needs the follow set; wait for it so rows don't reshuffle on arrival.
  const followReady = !currentUser?.id || followedAuthorIds !== null;

  const readersRef = useRef<SocialFeedReaders>({
    readPosts: (before) => fetchGlobalFeedItems(PAGE_SIZE, before),
    readNews: (cursor) => spotlightRepository.fetchNewsFeed({ limit: NEWS_PAGE_SIZE, cursor }),
  });
  readersRef.current = {
    readPosts: (before) => fetchGlobalFeedItems(PAGE_SIZE, before),
    readNews: (cursor) => spotlightRepository.fetchNewsFeed({ limit: NEWS_PAGE_SIZE, cursor }),
  };

  const [feed, setFeed] = useState<SocialFeedState>(EMPTY_FEED);
  const feedRef = useRef(feed);
  feedRef.current = feed;
  // Snapshot of who you follow, taken per load: following someone mid-scroll doesn't reorder.
  const [boost, setBoost] = useState<ReadonlySet<string> | null>(null);
  const boostRef = useRef(boost);
  boostRef.current = boost;

  const plan = useMemo(() => planPostsLeadFeed({ ...feed, boostedAuthorIds: boost }), [feed, boost]);
  const rows = plan.rows;
  const [status, setStatus] = useState<FeedStatus>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const loadTokenRef = useRef(0);
  const lastLoadedAtRef = useRef(0);
  const seenRefreshVersionRef = useRef(getFeedRefreshVersion());

  const setItems = useCallback((action: SetStateAction<FeedItem[]>) => {
    setFeed((current) => ({
      ...current,
      posts: typeof action === 'function' ? action(current.posts) : action,
    }));
  }, []);
  const { deleteConfirmSheet, handleAuthorBlocked, requestDelete } = useFeedItemEditing(setItems, testID);

  const visibleNewsIds = useMemo(
    () => rows.flatMap((row) => (row.kind === 'news' ? [row.news.id] : [])),
    [rows],
  );
  const newsReactions = useNewsReactions(visibleNewsIds);
  const resetNewsReactions = newsReactions.reset;

  /** First page of both sources; only an error when both fail. */
  const readFirstPage = useCallback(async (token: number) => {
    const readers = readersRef.current;
    const [postsResult, newsResult] = await Promise.allSettled([
      readers.readPosts(),
      readers.readNews(null),
    ]);
    if (postsResult.status === 'rejected' && newsResult.status === 'rejected') {
      throw postsResult.reason;
    }
    const posts = postsResult.status === 'fulfilled' ? postsResult.value : [];
    const newsPage = newsResult.status === 'fulfilled' ? newsResult.value : null;
    const news = newsPage?.items ?? [];
    const first: SocialFeedState = {
      posts,
      postsDone: postsResult.status === 'rejected' || posts.length < PAGE_SIZE,
      news,
      newsCursor: newsPage?.nextCursor ?? null,
      newsDone: news.length === 0 || !newsPage?.nextCursor,
    };
    const snapshot = followedRef.current ? new Set(followedRef.current) : null;
    const grown = await growFeed(first, snapshot, readers, FIRST_LOAD_MIN_ROWS, () => token !== loadTokenRef.current);
    return grown ? { feed: grown, boost: snapshot } : null;
  }, []);

  /** Reads from the top. `mode` decides what the screen shows meanwhile and on failure. */
  const reload = useCallback((mode: 'blank' | 'quiet' | 'pull') => {
    const token = ++loadTokenRef.current;
    loadingMoreRef.current = false;
    setIsLoadingMore(false);
    if (mode === 'blank') {
      setStatus('loading');
      setFeed(EMPTY_FEED);
    }
    if (mode === 'pull') {
      setRefreshing(true);
      resetNewsReactions();
    }
    void (async () => {
      try {
        const result = await readFirstPage(token);
        if (!result || token !== loadTokenRef.current) {
          return;
        }
        setBoost(result.boost);
        setFeed(result.feed);
        setStatus('ready');
        lastLoadedAtRef.current = Date.now();
      } catch {
        // A quiet refetch keeps what is on screen.
        if (mode !== 'quiet' && token === loadTokenRef.current) {
          setStatus('error');
        }
      } finally {
        if (mode === 'pull' && token === loadTokenRef.current) {
          setRefreshing(false);
        }
      }
    })();
  }, [readFirstPage, resetNewsReactions]);

  const startedRef = useRef(false);
  useEffect(() => {
    if (followReady && !startedRef.current) {
      startedRef.current = true;
      reload('blank');
    }
  }, [followReady, reload]);

  // Same focus policy as Social FOR YOU: reload after posting, quiet refetch when stale.
  useFocusEffect(
    useCallback(() => {
      if (!startedRef.current) {
        return;
      }
      if (seenRefreshVersionRef.current !== getFeedRefreshVersion()) {
        seenRefreshVersionRef.current = getFeedRefreshVersion();
        reload('blank');
        return;
      }
      if (Date.now() - lastLoadedAtRef.current >= FEED_STALE_AFTER_MS) {
        reload('quiet');
      }
    }, [reload]),
  );

  const handleRefresh = useCallback(() => reload('pull'), [reload]);

  // Results are appended to the state as it is when they land, so a delete or block mid-read sticks.
  const handleLoadMore = useCallback(() => {
    if (loadingMoreRef.current || status !== 'ready') {
      return;
    }
    const start = feedRef.current;
    const startBoost = boostRef.current;
    const visibleBefore = planPostsLeadFeed({ ...start, boostedAuthorIds: startBoost }).rows.length;
    if (planPostsLeadFeed({ ...start, boostedAuthorIds: startBoost }).needs.length === 0) {
      return;
    }
    const token = loadTokenRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    void (async () => {
      try {
        const grown = await growFeed(
          start,
          startBoost,
          readersRef.current,
          visibleBefore + 1,
          () => token !== loadTokenRef.current,
        );
        if (!grown || token !== loadTokenRef.current) {
          return;
        }
        const addedPosts = grown.posts.slice(start.posts.length);
        const addedNews = grown.news.slice(start.news.length);
        setFeed((current) => {
          const seenPosts = new Set(current.posts.map((item) => item.key));
          const seenNews = new Set(current.news.map((item) => item.id));
          return {
            posts: [...current.posts, ...addedPosts.filter((item) => !seenPosts.has(item.key))],
            postsDone: grown.postsDone,
            news: [...current.news, ...addedNews.filter((item) => !seenNews.has(item.id))],
            newsCursor: grown.newsCursor,
            newsDone: grown.newsDone,
          };
        });
      } finally {
        if (token === loadTokenRef.current) {
          loadingMoreRef.current = false;
          setIsLoadingMore(false);
        }
      }
    })();
  }, [status]);

  const handleOpenCard = useCallback((cardId: string) => {
    router.push({ pathname: '/cards/[cardId]', params: { cardId } });
  }, [router]);

  const openComposer = useCallback(() => {
    router.push('/new-post' as never);
  }, [router]);
  const openComposerWithPhoto = useCallback(() => {
    router.push({ pathname: '/new-post', params: { pickPhoto: '1' } } as never);
  }, [router]);

  const isNewsLiked = (newsId: string) => {
    const thread = newsReactions.threads.get(newsId);
    return thread ? newsReactions.likedPostIds.has(thread.postId) : false;
  };
  const isNewsReposted = (newsId: string) => {
    const thread = newsReactions.threads.get(newsId);
    return thread ? newsReactions.repostedPostIds.has(thread.postId) : false;
  };

  // Rows close with their own 4pt band.
  const listBottomPadding = usePageBottomPadding({ trailingSpace: theme.borderWidths.sectionBand });

  const listEmpty =
    status === 'error' ? (
      <StateCard
        message="Please try again in a moment."
        style={styles.stateCard}
        testID={`${testID}-error`}
        title="Could not load the feed"
        variant="field"
      />
    ) : status === 'loading' ? (
      <StateCard
        centered
        loading
        message="Fetching the latest posts."
        style={styles.stateCard}
        testID={`${testID}-loading`}
        title="Loading feed"
        variant="field"
      />
    ) : (
      <StateCard
        message="No posts yet. Check back soon."
        style={styles.stateCard}
        testID={`${testID}-empty`}
        title="Nothing here yet"
        variant="field"
      />
    );

  return (
    <View style={[styles.fill, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <FlatList
        ref={listRef}
        contentContainerStyle={{ paddingBottom: listBottomPadding }}
        data={status === 'ready' ? rows : []}
        // Let a tap reach the comment sheet while its keyboard is up (see FeedScreen).
        keyboardShouldPersistTaps="handled"
        keyExtractor={(row: ForYouRow) => row.key}
        // Guests get no composer; posting needs an account.
        ListHeaderComponent={
          signedIn ? (
            <ComposePostRow
              onCompose={openComposer}
              onComposeWithPhoto={openComposerWithPhoto}
              testID={`${testID}-compose`}
            />
          ) : null
        }
        ListEmptyComponent={listEmpty}
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.footerSpinner}>
              <ActivityIndicator color={theme.colors.textSecondary} testID={`${testID}-loading-more`} />
            </View>
          ) : null
        }
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            onRefresh={handleRefresh}
            refreshing={refreshing}
            testID={`${testID}-refresh`}
            tintColor={theme.colors.gray400}
          />
        }
        renderItem={({ item: row }) => (
          <FeedRowView
            accessToken={accessToken}
            apiBaseUrl={apiBaseUrl}
            followedAuthorIds={followedAuthorIds}
            homeFeed
            newsLiked={row.kind === 'news' && isNewsLiked(row.news.id)}
            newsReposted={row.kind === 'news' && isNewsReposted(row.news.id)}
            newsThread={row.kind === 'news' ? newsReactions.threads.get(row.news.id) ?? null : null}
            onAuthorBlocked={handleAuthorBlocked}
            onFollowAuthor={handleFollowAuthor}
            onPressCard={handleOpenCard}
            onRequestDelete={requestDelete}
            onUnfollowAuthor={handleUnfollowAuthor}
            row={row}
            testID={testID}
            viewerHandle={viewerHandle}
          />
        )}
        style={styles.fill}
        testID={`${testID}-list`}
      />
      {deleteConfirmSheet}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  footerSpinner: {
    paddingVertical: layout.sectionGap,
  },
  stateCard: {
    // Rows are full-bleed; state cards re-inset themselves.
    marginHorizontal: layout.pageGutter,
    marginTop: layout.pageTopInset,
  },
});
