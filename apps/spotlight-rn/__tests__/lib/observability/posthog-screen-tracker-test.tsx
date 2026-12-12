import { render, waitFor } from '@testing-library/react-native';

import { PostHogScreenTracker, resolveScreenName } from '@/lib/observability/posthog-screen-tracker';

const mockCapturePostHogScreen = jest.fn();
let mockedPathname = '/';

jest.mock('expo-router', () => ({
  usePathname: () => mockedPathname,
}));

jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogScreen: (...args: unknown[]) => mockCapturePostHogScreen(...args),
}));

describe('PostHogScreenTracker', () => {
  beforeEach(() => {
    mockedPathname = '/social';
    mockCapturePostHogScreen.mockClear();
  });

  it('maps tracked routes to normalized screen names', async () => {
    const view = render(<PostHogScreenTracker />);

    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledWith('feed');
    });

    mockedPathname = '/account/blocked';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenNthCalledWith(2, 'account');
    });

    mockedPathname = '/cards/base1-4/scan-review';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenNthCalledWith(3, 'scan_review');
    });
  });

  it('reports the Profile tab as my_profile from all of its paths', async () => {
    // `/you` and `/portfolio` redirect to `/profile`; all must report one name.
    mockedPathname = '/you';
    const view = render(<PostHogScreenTracker />);

    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledWith('my_profile');
    });

    for (const path of ['/portfolio', '/profile']) {
      mockedPathname = path;
      view.rerender(<PostHogScreenTracker />);
      await waitFor(() => {
        expect(mockCapturePostHogScreen).toHaveBeenCalledTimes(1);
      });
    }
  });

  it('deduplicates repeated screen names and skips untracked routes', async () => {
    mockedPathname = '/scan';
    const view = render(<PostHogScreenTracker />);

    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledTimes(1);
    });

    mockedPathname = '/scan/live';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledTimes(1);
    });

    mockedPathname = '/cards/base1-4';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenNthCalledWith(2, 'card_detail');
    });

    mockedPathname = '/cards/base2-8';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledTimes(2);
    });

    mockedPathname = '/some-untracked-route';
    view.rerender(<PostHogScreenTracker />);
    await waitFor(() => {
      expect(mockCapturePostHogScreen).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    ['/wishlist', 'watchlist'],
    ['/meta', 'meta'],
    ['/meta/group/vintage:raw:nm', 'meta_group'],
    ['/news', 'news'],
    ['/calendar', 'calendar'],
    ['/events', 'events'],
    ['/events/pomona-2026', 'event_detail'],
    ['/set-spotlight/sv8', 'set_spotlight'],
    ['/search/people', 'people_search'],
    ['/', 'home'],
    ['/index', 'home'],
    ['/profile', 'my_profile'],
    ['/portfolio/anything', 'my_profile'],
    ['/u/ash', 'user_profile'],
    ['/u/ash/followers', 'user_profile'],
    ['/chat', 'chat'],
    ['/for-you', 'for_you'],
    ['/feed', 'feed'],
    ['/social', 'feed'],
    ['/edit-profile', 'edit_profile'],
    ['/pro', 'paywall'],
    ['/grading/plan', 'grading'],
    ['/grading/card/base1-4', 'grading'],
    ['/catalog/expansion/sv8', 'set_detail'],
    ['/catalog/expansion-browser', 'set_browser'],
    ['/post/abc', 'post'],
    ['/messages', 'messages'],
    ['/messages/conv-1', 'messages'],
    ['/notifications', 'notifications'],
    ['/insights', 'insights'],
    ['/account/alerts', 'alerts'],
    ['/account', 'account'],
    ['/account/blocked', 'account'],
    ['/catalog/game/pokemon', 'catalog_game'],
    ['/catalog/search', 'catalog_search'],
  ])('maps %s to %s', (pathname, name) => {
    expect(resolveScreenName(pathname)).toBe(name);
  });
});
