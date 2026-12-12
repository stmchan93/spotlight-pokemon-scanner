import { StyleSheet } from 'react-native';
import { fireEvent, screen, within } from '@testing-library/react-native';

import { colors } from '@spotlight/design-system';

import { formatPostEventBadge } from '@/features/social/components/post-event-badge';
import { PostCard } from '@/features/social/components/post-card';
import { resetPostEventLabelReadsForTests } from '@/features/events/hooks/use-post-event-label';
import type { FeedPost } from '@/features/social/social-service';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn() }),
}));

jest.mock('@/features/social/social-service', () => ({
  fetchLikedPostIds: jest.fn(async () => new Set()),
  fetchRepostedPostIds: jest.fn(async () => new Set()),
  likePost: jest.fn(async () => true),
  unlikePost: jest.fn(async () => true),
  repostPost: jest.fn(async () => true),
  unrepostPost: jest.fn(async () => true),
  fetchComments: jest.fn(async () => []),
  fetchLikedCommentIds: jest.fn(async () => new Set()),
  blockUser: jest.fn(async () => true),
  reportContent: jest.fn(async () => true),
}));

const base: FeedPost = {
  id: 'post-1',
  authorId: 'author-1',
  author: { displayName: 'Ash', handle: 'ash', avatarUrl: null, isVerified: false },
  body: 'Slabs at the show',
  cardId: null,
  likeCount: 0,
  commentCount: 0,
  repostCount: 0,
  createdAt: '2026-10-24T20:00:00.000Z',
  media: [],
};

describe('PostCard show badge', () => {
  beforeEach(() => {
    mockPush.mockClear();
    resetPostEventLabelReadsForTests();
  });

  it('draws nothing on an untagged post', () => {
    renderWithProviders(<PostCard post={base} />);
    expect(screen.queryByTestId('post-card-event-badge')).toBeNull();
  });

  it('names the show from the shared events cache and opens it', async () => {
    const fetchSpotlightEvents = jest.fn();
    renderWithProviders(<PostCard post={{ ...base, eventId: 'hawaii-2026-10', boothVendorId: null }} />, {
      spotlightRepository: createTestSpotlightRepository({
        fetchSpotlightEvents: (...args) => {
          fetchSpotlightEvents(...args);
          return createTestSpotlightRepository().fetchSpotlightEvents();
        },
      }),
    });

    expect(await screen.findByText('📍 Spotlight Hawaii')).toBeTruthy();
    fireEvent.press(screen.getByTestId('post-card-event-badge'));
    expect(mockPush).toHaveBeenCalledWith('/events/hawaii-2026-10');
    expect(fetchSpotlightEvents).toHaveBeenCalledTimes(1);
  });

  it('never shows a table: a booth-tagged post shows the show title only and opens the show', async () => {
    renderWithProviders(
      <PostCard post={{ ...base, eventId: 'hawaii-2026-10', boothVendorId: 'main-street-cards' }} />,
    );

    expect(await screen.findByText('📍 Spotlight Hawaii')).toBeTruthy();
    expect(screen.queryByText(/Table/)).toBeNull();
    expect(screen.queryByText(/Main Street Cards/)).toBeNull();
    fireEvent.press(screen.getByTestId('post-card-event-badge'));
    expect(mockPush).toHaveBeenCalledWith('/events/hawaii-2026-10');
  });

  it("draws no badge on the show's own feed, even on a booth post", () => {
    renderWithProviders(
      <PostCard
        post={{ ...base, eventId: 'hawaii-2026-10', boothVendorId: 'main-street-cards' }}
        showEventBadge={false}
      />,
    );
    expect(screen.queryByTestId('post-card-event-badge')).toBeNull();
    expect(screen.queryByText(/Table/)).toBeNull();
  });

  it('reads the events list once for a whole feed of tagged posts', async () => {
    const fetchSpotlightEvents = jest.fn(() => createTestSpotlightRepository().fetchSpotlightEvents());
    renderWithProviders(
      <>
        {['a', 'b', 'c'].map((id) => (
          <PostCard key={id} post={{ ...base, id, eventId: 'hawaii-2026-10', boothVendorId: null }} testID={`card-${id}`} />
        ))}
      </>,
      { spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents }) },
    );
    expect(await screen.findAllByText('📍 Spotlight Hawaii')).toHaveLength(3);
    expect(fetchSpotlightEvents).toHaveBeenCalledTimes(1);
  });
});

describe('formatPostEventBadge', () => {
  it('is the show title only, with a generic label until the show is known', () => {
    expect(formatPostEventBadge('Spotlight Ontario')).toBe('📍 Spotlight Ontario');
    expect(formatPostEventBadge(null)).toBe('📍 Card show');
  });
});

describe('PostCard intent chip', () => {
  const tagged = { ...base, eventId: 'hawaii-2026-10', boothVendorId: 'main-street-cards', intent: 'selling' as const };

  it('is a small purple500 chip with gray0 caps, in the header under the date', () => {
    renderWithProviders(<PostCard post={tagged} showEventBadge={false} />);
    const chip = screen.getByTestId('post-card-intent');
    expect(StyleSheet.flatten(chip.props.style)).toEqual(expect.objectContaining({ backgroundColor: colors.purple500 }));
    const label = within(chip).getByText('SELLING');
    expect(StyleSheet.flatten(label.props.style)).toEqual(expect.objectContaining({ color: colors.gray0, fontSize: 11 }));
    expect(screen.queryByTestId('post-card-intent-row')).toBeNull();
    expect(screen.queryByTestId('post-card-find-on-map')).toBeNull();
  });

  it('still filters on tap', () => {
    const onPressIntent = jest.fn();
    renderWithProviders(<PostCard onPressIntent={onPressIntent} post={tagged} />);
    fireEvent.press(screen.getByTestId('post-card-intent'));
    expect(onPressIntent).toHaveBeenCalledWith('selling');
  });

  it('is not shown on an untagged post', () => {
    renderWithProviders(<PostCard post={{ ...base, intent: 'selling' }} />);
    expect(screen.queryByTestId('post-card-intent')).toBeNull();
  });
});
