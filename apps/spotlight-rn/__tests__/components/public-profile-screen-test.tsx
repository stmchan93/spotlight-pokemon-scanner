import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import type { InventoryCardEntry } from '@spotlight/api-client';
import { cardGrid } from '@spotlight/design-system';

import type { UserProfile } from '@/features/auth/auth-models';
import {
  fetchProfileByHandle,
  fetchProfileById,
  followUser,
  isFollowing,
  unfollowUser,
} from '@/features/profile/profile-service';
import { findOrCreateDm } from '@/features/social/dm-service';
import { fetchAuthorActivity } from '@/features/social/social-service';
import {
  PublicProfileScreen,
  isStatusBarOverProfileCover,
} from '@/features/profile/screens/public-profile-screen';
import { PROFILE_SHEET_OVERLAP } from '@/features/profile/components/profile-header';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

// Shared across renders so navigation assertions can inspect it. `mock`-prefixed
// so babel-plugin-jest-hoist allows it inside the hoisted factory below.
const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));

// Surfaces the requested status-bar style so tests can read it.
jest.mock('@/components/focused-status-bar', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    FocusedStatusBar: ({ style }: { style: string }) => (
      <View accessibilityValue={{ text: style }} testID="focused-status-bar" />
    ),
  };
});

// The `new_tab_layout` switch; off unless a test turns it on.
let mockNewTabLayout = false;
jest.mock('@/lib/new-tab-layout', () => ({
  isNewTabLayoutEnabled: () => mockNewTabLayout,
}));

jest.mock('@/features/social/dm-service', () => ({
  findOrCreateDm: jest.fn(),
}));

jest.mock('@/features/profile/profile-service', () => ({
  fetchProfileByHandle: jest.fn(),
  fetchProfileById: jest.fn(),
  isFollowing: jest.fn(),
  followUser: jest.fn(),
  unfollowUser: jest.fn(),
}));

jest.mock('@/features/social/social-service', () => ({
  fetchAuthorActivity: jest.fn(),
  fetchRepostedPostIds: jest.fn(async () => new Set()),
  repostPost: jest.fn(async () => true),
  unrepostPost: jest.fn(async () => true),
  fetchLikedPostIds: jest.fn(async () => new Set()),
  likePost: jest.fn(async () => true),
  unlikePost: jest.fn(async () => true),
  fetchComments: jest.fn(async () => []),
  addComment: jest.fn(async () => null),
  likeComment: jest.fn(async () => true),
  unlikeComment: jest.fn(async () => true),
}));

/**
 * Activity rows for posts this collector WROTE. `fetchAuthorActivity` returns
 * `{ post, repostedAt }` — `repostedAt` is what marks a row as passed-on rather
 * than authored, so it is null here.
 */
function authored(...posts: unknown[]) {
  return posts.map((post) => ({ post, repostedAt: null }));
}

function buildPost(overrides: { id: string } & Record<string, unknown>) {
  return {
    authorId: 'user-1',
    author: { displayName: 'Ash Ketchum', handle: 'ash', avatarUrl: null, isVerified: true },
    body: 'A post body',
    cardId: null,
    likeCount: 0,
    commentCount: 0,
    repostCount: 0,
    createdAt: '2026-05-01T00:00:00.000Z',
    media: [],
    ...overrides,
  };
}

// The auth-provider test bypass signs in as this synthetic user, so the viewer's
// id is fixed. A profile whose userID differs is "someone else" (Follow shows);
// a profile with this exact id is "your own" (Follow hides).
const VIEWER_ID = '00000000-0000-0000-0000-000000000001';

const profile: UserProfile = {
  userID: 'user-1',
  displayName: 'Ash Ketchum',
  avatarURL: null,
  labelerEnabled: false,
  adminEnabled: false,
  handle: 'ash',
  bio: 'Gotta collect them all.',
  location: 'Pallet Town',
  socialLink: null,
  isVerified: true,
  reputation: 56,
  followerCount: 12,
  followingCount: 34,
  postCount: 2,
};

function buildEntry(
  overrides: Partial<InventoryCardEntry> & Pick<InventoryCardEntry, 'id' | 'name'>,
): InventoryCardEntry {
  return {
    cardId: overrides.cardId ?? `card-${overrides.id}`,
    cardNumber: '#001/100',
    setName: 'Test Set',
    imageUrl: 'https://example.com/card.png',
    marketPrice: 12.5,
    hasMarketPrice: true,
    currencyCode: 'USD',
    quantity: 1,
    addedAt: '2026-05-01T00:00:00.000Z',
    kind: 'raw',
    conditionCode: 'near_mint',
    conditionLabel: 'Near Mint',
    conditionShortLabel: 'NM',
    ...overrides,
  };
}

function renderPublicProfile(
  props: Partial<React.ComponentProps<typeof PublicProfileScreen>> = {},
  repositoryOverrides: Parameters<typeof createTestSpotlightRepository>[0] = {},
) {
  const repository = createTestSpotlightRepository({
    getProfileDeckEntries: async () => [
      buildEntry({ id: 'entry-1', name: 'Pikachu' }),
      buildEntry({ id: 'entry-2', name: 'Charizard' }),
    ],
    getProfilePortfolioSummary: async () => ({
      userId: 'user-1',
      totalValue: 1234.5,
      cardCount: 2,
      currency: 'USD',
    }),
    ...repositoryOverrides,
  });

  return renderWithProviders(<PublicProfileScreen handle="ash" {...props} />, {
    spotlightRepository: repository,
  });
}

describe('PublicProfileScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNewTabLayout = false;
    (fetchProfileByHandle as jest.Mock).mockResolvedValue(profile);
    (fetchProfileById as jest.Mock).mockResolvedValue(null);
    (isFollowing as jest.Mock).mockResolvedValue(false);
    (followUser as jest.Mock).mockResolvedValue(true);
    (unfollowUser as jest.Mock).mockResolvedValue(true);
    (fetchAuthorActivity as jest.Mock).mockResolvedValue([]);
    (findOrCreateDm as jest.Mock).mockResolvedValue('conversation-1');
  });

  describe('tabs by layout', () => {
    it('keeps Collection · Watchlist · Activity with the switch off', async () => {
      renderPublicProfile();
      await waitFor(() => expect(screen.getByTestId('public-profile-tabs')).toBeTruthy());

      expect(screen.getByTestId('public-profile-tabs-tab-collection')).toBeTruthy();
      expect(screen.getByTestId('public-profile-tabs-tab-wishlist')).toBeTruthy();
      expect(screen.getByTestId('public-profile-tabs-tab-activity')).toBeTruthy();
      expect(screen.queryByTestId('public-profile-tabs-tab-masterset')).toBeNull();
      expect(screen.queryByTestId('public-profile-tabs-tab-events')).toBeNull();
    });

    it('shows Collection · Post · Master Set · Card Shows with the switch on', async () => {
      mockNewTabLayout = true;
      renderPublicProfile();
      await waitFor(() => expect(screen.getByTestId('public-profile-tabs')).toBeTruthy());

      expect(screen.getByTestId('public-profile-tabs-tab-collection')).toBeTruthy();
      expect(screen.getByTestId('public-profile-tabs-tab-activity')).toHaveTextContent('POST');
      expect(screen.getByTestId('public-profile-tabs-tab-masterset')).toHaveTextContent('MASTER SET');
      expect(screen.getByTestId('public-profile-tabs-tab-events')).toHaveTextContent('CARD SHOWS');
      expect(screen.queryByTestId('public-profile-tabs-tab-wishlist')).toBeNull();
      expect(screen.queryByTestId('public-profile-tabs-tab-forsale')).toBeNull();
    });

    it('opens a ?tab=wishlist link on Collection with the switch on', async () => {
      mockNewTabLayout = true;
      renderPublicProfile({ initialTab: 'wishlist' });
      await waitFor(() => expect(screen.getByTestId('public-profile-tabs')).toBeTruthy());

      expect(screen.getByTestId('public-profile-tabs-tab-collection').props.accessibilityState).toEqual(
        expect.objectContaining({ selected: true }),
      );
    });

    it('draws empty states for Master Set and Events, and their posts under Post', async () => {
      mockNewTabLayout = true;
      (fetchAuthorActivity as jest.Mock).mockResolvedValue(
        authored(buildPost({ id: 'post-1', body: 'Pulled a Charizard' })),
      );
      renderPublicProfile();
      await waitFor(() => expect(screen.getByTestId('public-profile-tabs')).toBeTruthy());

      expect(screen.getByTestId('public-profile-masterset-empty')).toBeTruthy();
      expect(screen.getByText('No saved shows')).toBeTruthy();

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-activity'));
      await waitFor(() => expect(screen.getByText('Pulled a Charizard')).toBeTruthy());
      expect(fetchAuthorActivity).toHaveBeenCalledWith('user-1');
    });
  });

  describe('status bar over the cover', () => {
    const statusBarStyle = () => screen.getByTestId('focused-status-bar').props.accessibilityValue.text;

    it('is light over a cover photo at rest', async () => {
      (fetchProfileByHandle as jest.Mock).mockResolvedValue({ ...profile, coverURL: 'https://example.com/cover.jpg' });
      renderPublicProfile();
      await waitFor(() => expect(screen.getByTestId('public-profile-header')).toBeTruthy());
      expect(statusBarStyle()).toBe('light');
    });

    it('is dark when the collector has no cover', async () => {
      renderPublicProfile();
      await waitFor(() => expect(screen.getByTestId('public-profile-header')).toBeTruthy());
      expect(statusBarStyle()).toBe('dark');
    });

    it('flips dark once the white sheet scrolls under the bar', () => {
      const header = 400;
      const statusBarHeight = 59;
      // Unmeasured header = at rest.
      expect(isStatusBarOverProfileCover({ scrollOffset: 9999, headerHeight: 0, statusBarHeight })).toBe(true);
      // At rest, and iOS's negative rest offset, the cover is under the bar.
      expect(isStatusBarOverProfileCover({ scrollOffset: 0, headerHeight: header, statusBarHeight })).toBe(true);
      expect(isStatusBarOverProfileCover({ scrollOffset: -statusBarHeight, headerHeight: header, statusBarHeight })).toBe(true);
      // The sheet top crosses the middle of the status bar.
      const crossing = header - PROFILE_SHEET_OVERLAP - statusBarHeight / 2;
      expect(isStatusBarOverProfileCover({ scrollOffset: crossing - 1, headerHeight: header, statusBarHeight })).toBe(true);
      expect(isStatusBarOverProfileCover({ scrollOffset: crossing, headerHeight: header, statusBarHeight })).toBe(false);
      expect(isStatusBarOverProfileCover({ scrollOffset: header, headerHeight: header, statusBarHeight })).toBe(false);
    });
  });

  it('shows a loading state before the profile resolves', () => {
    (fetchProfileByHandle as jest.Mock).mockReturnValue(new Promise(() => {}));

    renderPublicProfile();

    expect(screen.getByTestId('public-profile-loading')).toBeTruthy();
  });

  it('renders the profile header with the fetched counts', async () => {
    renderPublicProfile();

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-header')).toBeTruthy();
    });

    // Same top section as your own Profile (Figma 7373:15018): the handle, no name line.
    expect(screen.queryByText('ASH KETCHUM')).toBeNull();
    expect(screen.getByTestId('public-profile-header-name').props.children).toBe('ash');
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('34')).toBeTruthy();
    expect(screen.getByText('56')).toBeTruthy();
  });

  it('resolves by handle, and falls back to the user id when no handle matches', async () => {
    (fetchProfileByHandle as jest.Mock).mockResolvedValue(null);
    (fetchProfileById as jest.Mock).mockResolvedValue({ ...profile, handle: null });

    renderPublicProfile({ handle: 'ash', userId: 'user-1' });

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-header')).toBeTruthy();
    });

    expect(fetchProfileByHandle).toHaveBeenCalledWith('ash');
    expect(fetchProfileById).toHaveBeenCalledWith('user-1');
  });

  it('shows the visitor-visible portfolio total and card grid', async () => {
    renderPublicProfile();

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-total-value')).toBeTruthy();
    });

    // Figma 4157:74912/74917 collapsed the old two-line headline into one
    // compact "Main Collection / Total Value" row — no separate count line.
    expect(screen.getByText('MAIN COLLECTION')).toBeTruthy();
    expect(screen.getByTestId('public-profile-total-value')).toHaveTextContent(
      'TOTAL: $1,234.50',
    );
    expect(screen.getByTestId('public-profile-collection-grid-row-0')).toBeTruthy();
    expect(screen.getByText('Pikachu')).toBeTruthy();
  });

  it('does not render a portfolio chart for visitors', async () => {
    renderPublicProfile();

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-total-value')).toBeTruthy();
    });

    expect(screen.queryByTestId('portfolio-chart-card')).toBeNull();
    expect(screen.queryByTestId('portfolio-balance-header')).toBeNull();
  });

  // For Sale used to render a gated "Coming soon" page. A tab that costs a third
  // of the bar and answers nothing is worse than no tab, so it is hidden until
  // the feature exists — see `FOR_SALE_TAB_ENABLED`, which keeps every render
  // path for it alive and type-checked rather than commenting them out.
  it('does not offer a For Sale tab while the feature is unbuilt', async () => {
    renderPublicProfile();

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
    });

    expect(screen.queryByTestId('public-profile-tabs-tab-forsale')).toBeNull();
    expect(screen.queryByText('Coming soon')).toBeNull();
    // The two live tabs are untouched.
    expect(screen.getByTestId('public-profile-tabs-tab-collection')).toBeTruthy();
    expect(screen.getByTestId('public-profile-tabs-tab-activity')).toBeTruthy();
  });

  describe('the Wishlist tab', () => {
    it('does not read the wishlist until the tab is opened', async () => {
      const getProfileWishlistEntries = jest.fn(async () => [
        buildEntry({ id: 'want-1', name: 'Umbreon VMAX' }),
      ]);
      renderPublicProfile({}, { getProfileWishlistEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });

      // The wishlist read is the same expensive per-owner computation as the
      // collection — it must not be paid for on a visit that never opens the tab.
      expect(getProfileWishlistEntries).not.toHaveBeenCalled();

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      await waitFor(() => {
        expect(getProfileWishlistEntries).toHaveBeenCalledTimes(1);
      });
      expect(getProfileWishlistEntries).toHaveBeenCalledWith('user-1', {
        limit: 200,
        offset: 0,
      });
    });

    it('renders the wishlist grid under its own testID root', async () => {
      renderPublicProfile(
        {},
        {
          getProfileWishlistEntries: async () => [
            buildEntry({ id: 'want-1', name: 'Umbreon VMAX' }),
            buildEntry({ id: 'want-2', name: 'Moonbreon' }),
          ],
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      // Collection and Wishlist are mounted at the SAME time by the pager, so a
      // shared grid root would make these ids ambiguous.
      await waitFor(() => {
        expect(screen.getByTestId('public-profile-wishlist-grid-tile-want-1')).toBeTruthy();
      });
      expect(screen.getByTestId('public-profile-collection-grid-tile-entry-1')).toBeTruthy();
    });

    // Watched cards are mostly ones the collector does NOT own (quantity 0), so
    // a count on those tiles would read "0". Collection tiles keep theirs.
    it('shows no quantity count on watchlist tiles', async () => {
      renderPublicProfile(
        {},
        {
          getProfileWishlistEntries: async () => [
            buildEntry({ id: 'want-1', name: 'Umbreon VMAX', quantity: 0 }),
            buildEntry({ id: 'want-2', name: 'Moonbreon', quantity: 0 }),
          ],
        },
      );

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-wishlist-grid-tile-want-1')).toBeTruthy();
      });
      expect(screen.queryByTestId('public-profile-wishlist-grid-tile-want-1-quantity')).toBeNull();
      expect(screen.queryByText(/QTY 0/)).toBeNull();
      // Collection tiles write the count out on the condition line (Figma 7257:4537).
      expect(screen.getByTestId('public-profile-collection-grid-tile-entry-1-quality'))
        .toHaveTextContent('NEAR MINT · QTY 1');
    });

    /*
      THE GRID HAS TO CLOSE. This screen chunks its own rows rather than using
      `CollectionMasonryGrid`, so that component's coverage does not reach it.
      With an odd count the last row is half-full and must still end on a gap.
    */
    it('closes the wishlist grid under its final row', async () => {
      renderPublicProfile(
        {},
        {
          getProfileWishlistEntries: async () => [
            buildEntry({ id: 'want-1', name: 'Umbreon VMAX' }),
            buildEntry({ id: 'want-2', name: 'Moonbreon' }),
            buildEntry({ id: 'want-3', name: 'Mega Starmie ex' }),
          ],
        },
      );

      await waitFor(() => expect(screen.getByTestId('public-profile-tabs')).toBeTruthy());
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));
      await waitFor(() =>
        expect(screen.getByTestId('public-profile-wishlist-grid-tile-want-3')).toBeTruthy(),
      );

      const rowStyle = (rowIndex: number) =>
        StyleSheet.flatten(
          screen.getByTestId(`public-profile-wishlist-grid-row-${rowIndex}`).props.style,
        ) as { paddingBottom?: number; paddingTop?: number };

      // Three cards → two rows; the last one closes the grid with a bottom gap.
      expect(rowStyle(1).paddingBottom).toBe(cardGrid.gap);
      expect(rowStyle(0).paddingBottom ?? 0).toBe(0);
      expect(rowStyle(0).paddingTop).toBe(cardGrid.gap);
    });

    it('does not refetch when the tab is re-selected', async () => {
      const getProfileWishlistEntries = jest.fn(async () => [
        buildEntry({ id: 'want-1', name: 'Umbreon VMAX' }),
      ]);
      renderPublicProfile({}, { getProfileWishlistEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));
      await waitFor(() => {
        expect(getProfileWishlistEntries).toHaveBeenCalledTimes(1);
      });
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-collection'));
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      expect(getProfileWishlistEntries).toHaveBeenCalledTimes(1);
    });

    // A shared `?tab=wishlist` link must land ON the wishlist, not on Collection
    // with the visitor left to find the tab themselves.
    it('opens directly on the wishlist when a deep link asks for it', async () => {
      const getProfileWishlistEntries = jest.fn(async () => [
        buildEntry({ id: 'want-1', name: 'Umbreon VMAX' }),
      ]);
      renderPublicProfile({ initialTab: 'wishlist' }, { getProfileWishlistEntries });

      await waitFor(() => {
        expect(getProfileWishlistEntries).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(screen.getByTestId('public-profile-wishlist-grid-tile-want-1')).toBeTruthy();
      });
    });

    // Gated tabs are filtered out of the bar, so honouring a link to one would
    // strand the visitor on a page with no way back to it.
    it('falls back to Collection when a link names a tab that is not offered', async () => {
      const getProfileWishlistEntries = jest.fn(async () => []);
      renderPublicProfile({ initialTab: 'forsale' }, { getProfileWishlistEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });
      expect(screen.getByTestId('public-profile-collection-grid-tile-entry-1')).toBeTruthy();
      expect(getProfileWishlistEntries).not.toHaveBeenCalled();
    });

    it('shows a friendly empty state when nothing is wishlisted', async () => {
      renderPublicProfile({}, { getProfileWishlistEntries: async () => [] });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      await waitFor(() => {
        expect(screen.getByText('No cards on their watchlist yet')).toBeTruthy();
      });
    });

    it('keeps the tab usable and allows a retry when the read fails', async () => {
      const getProfileWishlistEntries = jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([buildEntry({ id: 'want-1', name: 'Umbreon VMAX' })]);
      renderPublicProfile({}, { getProfileWishlistEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      await waitFor(() => {
        expect(screen.getByText('Could not load this watchlist')).toBeTruthy();
      });

      // A failed read must not pin the error for the rest of the visit.
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-collection'));
      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-wishlist'));

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-wishlist-grid-tile-want-1')).toBeTruthy();
      });
    });
  });

  describe('the Activity tab', () => {
    it('renders the collector\'s posts', async () => {
      (fetchAuthorActivity as jest.Mock).mockResolvedValue(
        authored(
          buildPost({ id: 'post-1', body: 'First scan of the day!' }),
          buildPost({ id: 'post-2', body: 'Just pulled a Charizard' }),
        ),
      );

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-activity'));

      await waitFor(() => {
        expect(screen.getByText('First scan of the day!')).toBeTruthy();
      });
      expect(fetchAuthorActivity).toHaveBeenCalledWith('user-1');
      expect(screen.getByText('Just pulled a Charizard')).toBeTruthy();
    });

    it('shows a friendly empty state when there are no posts', async () => {
      (fetchAuthorActivity as jest.Mock).mockResolvedValue([]);

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-activity'));

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-activity-empty')).toBeTruthy();
      });
      expect(screen.getByText('No posts yet')).toBeTruthy();
      expect(screen.getByText('This collector has no posts yet.')).toBeTruthy();
    });

    it('renders a card chip on a post anchored to a card', async () => {
      (fetchAuthorActivity as jest.Mock).mockResolvedValue(
        authored(buildPost({ id: 'post-1', body: 'Look at this one', cardId: 'card-xyz' })),
      );

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-tabs')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-tabs-tab-activity'));

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-post-card-chip')).toBeTruthy();
      });
      expect(screen.getByText('View card')).toBeTruthy();
    });
  });

  it('renders a not-found state for a handle that matches nobody', async () => {
    (fetchProfileByHandle as jest.Mock).mockResolvedValue(null);

    renderPublicProfile({ handle: 'ghost' });

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-not-found')).toBeTruthy();
    });

    expect(screen.getByText('Profile not found')).toBeTruthy();
  });

  it('keeps the header and shows an error state when the collection read fails', async () => {
    renderPublicProfile({}, {
      getProfileDeckEntries: async () => {
        throw new Error('backend unreachable');
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-collection-error')).toBeTruthy();
    });

    expect(screen.getByTestId('public-profile-header')).toBeTruthy();
  });

  it('calls onOpenEntry when a card is tapped', async () => {
    const onOpenEntry = jest.fn();

    renderPublicProfile({ onOpenEntry });

    await waitFor(() => {
      expect(screen.getByTestId('public-profile-collection-grid-tile-entry-1')).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('public-profile-collection-grid-tile-entry-1'));

    expect(onOpenEntry).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'entry-1', name: 'Pikachu' }),
    );
  });

  describe('the Follow button', () => {
    it('is hidden when you are viewing your own profile', async () => {
      (fetchProfileByHandle as jest.Mock).mockResolvedValue({ ...profile, userID: VIEWER_ID });

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-header')).toBeTruthy();
      });

      expect(screen.queryByTestId('public-profile-follow-button')).toBeNull();
      // Your own profile never fires an isFollowing read.
      expect(isFollowing).not.toHaveBeenCalled();
    });

    it('shows Follow for someone else and seeds from isFollowing', async () => {
      (isFollowing as jest.Mock).mockResolvedValue(true);

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING');
      });
      expect(isFollowing).toHaveBeenCalledWith('user-1');
    });

    it('optimistically flips to Following and bumps the follower count on press', async () => {
      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent(/^FOLLOW$/);
      });
      // Seeded from the profile's follower_count.
      expect(screen.getByText('12')).toBeTruthy();

      fireEvent.press(screen.getByTestId('public-profile-follow-button'));

      // Optimistic: label + count flip before the write settles.
      expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING');
      expect(screen.getByText('13')).toBeTruthy();

      await waitFor(() => expect(followUser).toHaveBeenCalledWith('user-1'));
      // Still followed after the successful write.
      expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING');
      expect(screen.getByText('13')).toBeTruthy();
    });

    it('rolls back the flip and the count when followUser fails', async () => {
      (followUser as jest.Mock).mockResolvedValue(false);

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent(/^FOLLOW$/);
      });

      fireEvent.press(screen.getByTestId('public-profile-follow-button'));

      // Optimistic flip lands first...
      expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING');
      expect(screen.getByText('13')).toBeTruthy();

      // ...then the failed write rolls both back.
      await waitFor(() =>
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent(/^FOLLOW$/),
      );
      expect(screen.getByText('12')).toBeTruthy();
    });

    it('unfollows optimistically and rolls back when unfollowUser fails', async () => {
      (isFollowing as jest.Mock).mockResolvedValue(true);
      (unfollowUser as jest.Mock).mockResolvedValue(false);

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING');
      });

      fireEvent.press(screen.getByTestId('public-profile-follow-button'));

      // Optimistic unfollow: label + count drop.
      expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent(/^FOLLOW$/);
      expect(screen.getByText('11')).toBeTruthy();

      await waitFor(() =>
        expect(screen.getByTestId('public-profile-follow-button')).toHaveTextContent('FOLLOWING'),
      );
      expect(screen.getByText('12')).toBeTruthy();
    });
  });

  describe('the Message button', () => {
    it('is hidden when you are viewing your own profile', async () => {
      (fetchProfileByHandle as jest.Mock).mockResolvedValue({ ...profile, userID: VIEWER_ID });

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-header')).toBeTruthy();
      });

      // `findOrCreateDm` refuses a self-DM, so the control would only ever fail.
      expect(screen.queryByTestId('public-profile-message-button')).toBeNull();
    });

    it('opens the thread returned by findOrCreateDm, carrying the display name', async () => {
      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-message-button')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-message-button'));

      await waitFor(() => expect(findOrCreateDm).toHaveBeenCalledWith('user-1'));
      // `name` is what titles the thread header — the thread screen does no
      // identity lookup of its own.
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/messages/[conversationId]',
        params: { conversationId: 'conversation-1', name: 'Ash Ketchum' },
      });
    });

    it('does not navigate when findOrCreateDm returns null', async () => {
      (findOrCreateDm as jest.Mock).mockResolvedValue(null);

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-message-button')).toBeTruthy();
      });

      fireEvent.press(screen.getByTestId('public-profile-message-button'));

      // The failure is surfaced, and `/messages/null` is never pushed.
      await waitFor(() => {
        expect(screen.getByText("Couldn't open that conversation. Please try again.")).toBeTruthy();
      });
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('opens at most one thread when the button is double-tapped', async () => {
      let resolveDm: (value: string | null) => void = () => {};
      (findOrCreateDm as jest.Mock).mockReturnValue(
        new Promise<string | null>((resolve) => {
          resolveDm = resolve;
        }),
      );

      renderPublicProfile();

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-message-button')).toBeTruthy();
      });

      const button = screen.getByTestId('public-profile-message-button');
      fireEvent.press(button);
      fireEvent.press(button);

      expect(findOrCreateDm).toHaveBeenCalledTimes(1);

      resolveDm('conversation-1');

      await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    });
  });

  describe('paging past the first page', () => {
    const PAGE_SIZE = 200;

    function buildPage(offset: number, size: number) {
      return Array.from({ length: size }, (_unused, index) =>
        buildEntry({ id: `entry-${offset + index}`, name: `Card ${offset + index}` }),
      );
    }

    it('appends the next page when the grid reaches its end', async () => {
      const getProfileDeckEntries = jest.fn(
        async (_userID: string, query?: { limit?: number; offset?: number }) =>
          query?.offset === 0 ? buildPage(0, PAGE_SIZE) : buildPage(PAGE_SIZE, 5),
      );

      renderPublicProfile({}, { getProfileDeckEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-collection-grid-tile-entry-0')).toBeTruthy();
      });
      expect(getProfileDeckEntries).toHaveBeenCalledTimes(1);

      fireEvent(screen.getByTestId('public-profile-scroll-view'), 'endReached');

      // Assert on the fetch, not on a rendered tile: FlatList virtualizes, so the
      // 201st card is in state long before it is ever mounted.
      await waitFor(() => expect(getProfileDeckEntries).toHaveBeenCalledTimes(2));
      expect(getProfileDeckEntries).toHaveBeenNthCalledWith(
        2,
        'user-1',
        expect.objectContaining({ limit: PAGE_SIZE, offset: PAGE_SIZE }),
      );
    });

    it('does not page when the first response is short of a full page', async () => {
      const getProfileDeckEntries = jest.fn(async () => buildPage(0, 2));

      renderPublicProfile({}, { getProfileDeckEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-collection-grid-tile-entry-0')).toBeTruthy();
      });

      fireEvent(screen.getByTestId('public-profile-scroll-view'), 'endReached');

      await waitFor(() => expect(getProfileDeckEntries).toHaveBeenCalledTimes(1));
    });

    it('keeps the loaded cards and stops paging when a later page fails', async () => {
      const getProfileDeckEntries = jest.fn(
        async (_userID: string, query?: { limit?: number; offset?: number }) => {
          if (query?.offset === 0) {
            return buildPage(0, PAGE_SIZE);
          }
          throw new Error('backend down');
        },
      );

      renderPublicProfile({}, { getProfileDeckEntries });

      await waitFor(() => {
        expect(screen.getByTestId('public-profile-collection-grid-tile-entry-0')).toBeTruthy();
      });

      fireEvent(screen.getByTestId('public-profile-scroll-view'), 'endReached');

      await waitFor(() => expect(getProfileDeckEntries).toHaveBeenCalledTimes(2));
      // The first page survives the failure...
      expect(screen.getByTestId('public-profile-collection-grid-tile-entry-0')).toBeTruthy();

      // ...and paging is switched off rather than retried on every scroll.
      fireEvent(screen.getByTestId('public-profile-scroll-view'), 'endReached');
      await waitFor(() => expect(getProfileDeckEntries).toHaveBeenCalledTimes(2));
    });
  });
});
