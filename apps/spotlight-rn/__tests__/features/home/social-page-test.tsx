import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import type { NewsItem } from '@spotlight/api-client';

import { SocialPage } from '@/features/home/pages/social-page';
import { fetchFollowing } from '@/features/profile/profile-service';
import { fetchGlobalFeedItems } from '@/features/social/social-service';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
  useFocusEffect: jest.fn(),
}));

jest.mock('@/features/social/social-service', () => ({
  blockUser: jest.fn(async () => true),
  deletePost: jest.fn(async () => true),
  fetchGlobalFeedItems: jest.fn(),
  fetchLikedPostIds: jest.fn(async () => new Set()),
  fetchRepostedPostIds: jest.fn(async () => new Set()),
  likePost: jest.fn(async () => true),
  unlikePost: jest.fn(async () => true),
  repostPost: jest.fn(async () => true),
  unrepostPost: jest.fn(async () => true),
  fetchComments: jest.fn(async () => []),
  addComment: jest.fn(async () => ({ ok: false, reason: 'nope' })),
  likeComment: jest.fn(async () => true),
  unlikeComment: jest.fn(async () => true),
}));

jest.mock('@/features/social/news-thread-service', () => ({
  fetchNewsThreads: jest.fn(async () => new Map()),
}));

jest.mock('@/features/meta-feed/screens/components/open-link-out', () => ({
  openLinkOut: jest.fn(async () => undefined),
}));

jest.mock('@/features/profile/profile-service', () => ({
  ...jest.requireActual('@/features/profile/profile-service'),
  fetchFollowing: jest.fn(async () => []),
  followUser: jest.fn(async () => true),
  unfollowUser: jest.fn(async () => true),
}));

function feedItem(id: string, hoursAgo: number) {
  const at = new Date(Date.parse('2026-05-10T00:00:00Z') - hoursAgo * 3_600_000).toISOString();
  return {
    key: `post:${id}`,
    post: {
      id,
      authorId: `author-${id}`,
      author: { displayName: `Collector ${id}`, handle: `c${id}`, avatarUrl: null, isVerified: false },
      body: `Post ${id}`,
      cardId: null,
      likeCount: 0,
      commentCount: 0,
      repostCount: 0,
      createdAt: at,
      media: [],
    },
    repostedBy: null,
    repostedById: null,
    repostedAt: null,
    activityAt: at,
  };
}

function article(id: string): NewsItem {
  return {
    id,
    kind: 'news',
    source: 'Polygon',
    title: `Story ${id}`,
    url: `https://news.test/${id}`,
    imageUrl: null,
    publishedAt: '2026-05-10T00:00:00Z',
    game: 'pokemon',
    setId: null,
    cardIds: [],
    tags: [],
    video: null,
  };
}

const push = jest.fn();
const fetchNewsFeed = jest.fn();

function renderPage() {
  return renderWithProviders(<SocialPage />, {
    spotlightRepository: createTestSpotlightRepository({ fetchNewsFeed }),
  });
}

describe('SocialPage (Home → Social)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue({ push, back: jest.fn() });
    (useFocusEffect as jest.Mock).mockImplementation(() => undefined);
    (fetchGlobalFeedItems as jest.Mock).mockResolvedValue(
      ['1', '2', '3', '4', '5'].map((id, index) => feedItem(id, index + 1)),
    );
    fetchNewsFeed.mockResolvedValue({ items: [article('a'), article('b'), article('c')], nextCursor: null });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('mixes posts and news: posts lead, one story after every 3 posts, then news only', async () => {
    renderPage();
    await screen.findByText('Post 1');

    const list = screen.getByTestId('home-social-list');
    const order = (list.props.data as { key: string }[]).map((row) => row.key);
    expect(order).toEqual([
      'post:1', 'post:2', 'post:3', 'news:a',
      'post:4', 'post:5',
      'news:b', 'news:c',
    ]);
    expect(screen.getByTestId('home-social-news-a')).toBeTruthy();
    // Figma 7127:4964: a text-only news row on Home has no reactions.
    expect(screen.queryByTestId('home-social-news-a-metrics')).toBeNull();
    expect(fetchFollowing).toHaveBeenCalled();
  });

  it('has no NEWS / YOUR POSTS tabs and opens the composer from the composer row', async () => {
    renderPage();
    await screen.findByText('Post 1');

    expect(screen.queryByText('News')).toBeNull();
    expect(screen.queryByText('Your posts')).toBeNull();
    expect(screen.getByText('WHATS ON YOUR MIND?')).toBeTruthy();
    fireEvent.press(screen.getByTestId('home-social-compose-open'));
    expect(push).toHaveBeenCalledWith('/new-post');
    fireEvent.press(screen.getByTestId('home-social-compose-photo'));
    expect(push).toHaveBeenCalledWith({ pathname: '/new-post', params: { pickPhoto: '1' } });
  });

  it('draws user post photos full-bleed with the tightened list padding', async () => {
    renderPage();
    await screen.findByText('Post 1');
    const content = screen.getAllByTestId('home-social-post-content')[0];
    expect(content.props.style).toEqual(expect.arrayContaining([
      expect.objectContaining({ paddingTop: 8, paddingBottom: 8 }),
    ]));
  });

  it('shows the error state when both sources fail', async () => {
    (fetchGlobalFeedItems as jest.Mock).mockRejectedValue(new Error('down'));
    fetchNewsFeed.mockRejectedValue(new Error('down'));
    renderPage();
    await waitFor(() => expect(screen.getByTestId('home-social-error')).toBeTruthy());
  });

  it('shows the empty state when there is nothing to show', async () => {
    (fetchGlobalFeedItems as jest.Mock).mockResolvedValue([]);
    fetchNewsFeed.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(screen.getByTestId('home-social-empty')).toBeTruthy());
  });
});
