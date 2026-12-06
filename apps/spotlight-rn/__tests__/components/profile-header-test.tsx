import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';

import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SpotlightThemeProvider, colors } from '@spotlight/design-system';

import {
  PROFILE_SHEET_OVERLAP,
  ProfileHeader,
  profileHeaderSheetTop,
} from '../../src/features/profile/components/profile-header';

function renderHeader(node: React.ReactElement) {
  // SafeAreaProvider is required: the cover bleeds under the status bar by
  // -insets.top, so the header reads real insets now. `initialMetrics` keeps
  // them deterministic instead of waiting on an onLayout that never fires here.
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 393, height: 852 },
        insets: { top: 59, left: 0, right: 0, bottom: 34 },
      }}
    >
      <SpotlightThemeProvider>{node}</SpotlightThemeProvider>
    </SafeAreaProvider>,
  );
}

/**
 * The cover skeleton resolves the reduce-motion preference on a microtask.
 * Tests that mount it settle that promise inside `act` so the state update it
 * schedules is not reported as an un-acted update once the test body returns.
 */
async function flushMotionProbe() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('ProfileHeader', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('spans the safe area with AND without a photo', () => {
    /*
      The overlay header renders from the screen's very top (its pinned
      container starts at y0), so its height carries the status-bar inset and
      there is no negative-margin pull-up — that double-compensated and dragged
      the avatar into the toolbar.

      258 is a FLOOR now, not a fixed height. It used to be fixed, with the
      content absolutely filling it, which meant a profile with no bio still
      reserved the bio's lines and left a band of bare cover above the tab bar.
      The content sizes the block now; this keeps a sparse profile from
      collapsing into a letterbox.
    */
    const withPhoto = renderHeader(
      <ProfileHeader coverUrl="https://cdn.test/c.jpg" displayName="Ash" initials="AK" />,
    );
    const photoBlock = StyleSheet.flatten(screen.getByTestId('profile-header').props.style);
    expect(photoBlock.marginTop).toBeUndefined();
    expect(photoBlock.height).toBeUndefined();
    expect(photoBlock.minHeight).toBe(258 + (PROFILE_SHEET_OVERLAP - 16) + 59);
    withPhoto.unmount();

    renderHeader(<ProfileHeader displayName="Ash" initials="AK" />);
    const block = StyleSheet.flatten(screen.getByTestId('profile-header').props.style);
    expect(block.marginTop).toBeUndefined();
    expect(block.height).toBeUndefined();
    expect(block.minHeight).toBe(258 + (PROFILE_SHEET_OVERLAP - 16) + 59);
  });

  it('holds the tab bar 24pt off the stats row when there is no bio', () => {
    /*
      The ask, in the owner's friend's words (2026-09-11): with no bio the
      Collection/Activity bar should "hug the top" with 24pt between it and the
      Fame/Followers/Following row, instead of an awkward gap.

      The padding is 24 PLUS the sheet overlap, because the tab bar's rounded
      white band is drawn OVER the block's last PROFILE_SHEET_OVERLAP pt — pad
      only 24 and the sheet eats it and the stats row sits flush against the
      labels.
    */
    renderHeader(<ProfileHeader displayName="Ash" initials="AK" />);

    const content = StyleSheet.flatten(
      screen.getByTestId('profile-header-content').props.style,
    ) as { paddingBottom?: number };
    expect(content.paddingBottom).toBe(PROFILE_SHEET_OVERLAP + 24);
  });

  it('tucks the cover under the sheet deep enough for its 20pt continuous corners', () => {
    /*
      Design review 2026-11-16: "corner radius is missing 1 pixel on the left
      and right". A continuous (squircle) 20pt corner curves for ~1.5x its
      radius; with a 16pt lap its last pixel of curve hung below the cover's
      bottom edge. The lap must cover the whole curve, while the visible sheet
      top (shared with Events) stays where the design puts it.
    */
    expect(PROFILE_SHEET_OVERLAP).toBeGreaterThanOrEqual(Math.ceil(20 * 1.528));
    // Figma 6502:7657: the sheet's top edge sits at y=301 on a 59pt inset.
    expect(profileHeaderSheetTop(59)).toBe(301);
  });

  it('lets the action row own the bottom gap when there is one', () => {
    // The Follow/Message row brings its own Figma-specified spacing
    // (4157:74906); doubling it with the block's padding would push the sheet
    // a full row away from the buttons.
    renderHeader(
      <ProfileHeader actionRow={<Text>Follow</Text>} displayName="Ash" initials="AK" />,
    );

    const content = StyleSheet.flatten(
      screen.getByTestId('profile-header-content').props.style,
    ) as { paddingBottom?: number };
    expect(content.paddingBottom).toBe(0);
  });

  it('renders the display name', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" />);

    expect(screen.getByText('Ash Ketchum')).toBeTruthy();
  });

  /*
    NO EDIT PENCIL BESIDE THE NAME. This block carried an owner-only pencil at
    `profile-header-edit`, on the argument that the top bar of the day (Figma
    3505:14521) had four slots and none of them was edit. The profile toolbar
    (3670:47454) now gives edit a slot of its own, so the screen that owns the
    bar owns the affordance and this block draws identity only.
  */
  it('draws no edit control of its own', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" handle="ash" initials="AK" />);

    expect(screen.queryByTestId('profile-header-edit')).toBeNull();
    expect(screen.queryByLabelText('Edit profile')).toBeNull();
    // The identity it used to sit next to is untouched.
    // Handle leads (Figma 5938:21730); the person's name sits under it.
    expect(screen.getByTestId('profile-header-name').props.children).toBe('ash');
    expect(screen.getByText('ASH KETCHUM')).toBeTruthy();
  });

  it('renders the Verified badge when isVerified is set', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" isVerified />);

    // Icon-only badge beside the name (no "Verified" text in the overlay design).
    expect(screen.getByTestId('profile-header-verified')).toBeTruthy();
  });

  it('renders the bio text', () => {
    renderHeader(
      <ProfileHeader
        bio="Gotta collect them all."
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );

    expect(screen.getByText('Gotta collect them all.')).toBeTruthy();
  });

  it('prompts for a bio on your own empty profile, and opens the editor', () => {
    const onAddBioPress = jest.fn();
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" onAddBioPress={onAddBioPress} />);

    fireEvent.press(screen.getByText('Add a short bio. Tell collectors what you chase, sell, or trade.'));
    expect(onAddBioPress).toHaveBeenCalledTimes(1);
  });

  it('shows no prompt over a real bio, or on someone else\'s profile', () => {
    const { rerender } = renderHeader(
      <ProfileHeader bio="Gotta collect them all." displayName="Ash Ketchum" initials="AK" onAddBioPress={jest.fn()} />,
    );
    expect(screen.queryByText('Add a short bio. Tell collectors what you chase, sell, or trade.')).toBeNull();

    rerender(
      <SafeAreaProvider>
        <SpotlightThemeProvider>
          <ProfileHeader displayName="Ash Ketchum" initials="AK" />
        </SpotlightThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.queryByText('Add a short bio. Tell collectors what you chase, sell, or trade.')).toBeNull();
  });

  it('renders the three stat counts', () => {
    renderHeader(
      <ProfileHeader
        displayName="Ash Ketchum"
        followerCount={12}
        followingCount={34}
        initials="AK"
        reputation={56}
      />,
    );

    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('34')).toBeTruthy();
    expect(screen.getByText('56')).toBeTruthy();
  });

  it('renders the initials when avatarUrl is absent', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" />);

    expect(screen.getByText('AK')).toBeTruthy();
  });

  it('falls back to the gray-500 backdrop under the scrim', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" />);

    expect(screen.getByTestId('profile-header-cover-placeholder')).toBeTruthy();
    const block = StyleSheet.flatten(screen.getByTestId('profile-header').props.style);
    expect(block.backgroundColor).toBe(colors.gray500);
  });

  it('renders the uploaded cover banner instead of the placeholder', async () => {
    renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );

    const cover = screen.getByTestId('profile-header-cover');
    // Cropped to fill the banner band — a portrait photo must not letterbox.
    expect(cover.props.contentFit).toBe('cover');
    expect(cover.props.source).toEqual({ uri: 'https://cdn.test/covers/user-1.jpg' });
    expect(screen.queryByTestId('profile-header-cover-placeholder')).toBeNull();
    await flushMotionProbe();
  });

  it('shows a skeleton over the cover band while the photo is still loading', async () => {
    renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );

    expect(screen.getByTestId('profile-header-cover-skeleton')).toBeTruthy();
    await flushMotionProbe();
  });

  it('drops the skeleton once the cover photo loads', async () => {
    renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );
    await flushMotionProbe();

    act(() => {
      fireEvent(screen.getByTestId('profile-header-cover'), 'load');
    });

    expect(screen.queryByTestId('profile-header-cover-skeleton')).toBeNull();
    expect(screen.getByTestId('profile-header-cover')).toBeTruthy();
  });

  it('drops the skeleton when the cover photo fails, leaving the plain band', async () => {
    renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );
    await flushMotionProbe();

    act(() => {
      fireEvent(screen.getByTestId('profile-header-cover'), 'error');
    });

    // A failed cover must not pulse forever — the band settles to the same dark
    // backdrop a cover-less profile shows.
    expect(screen.queryByTestId('profile-header-cover-skeleton')).toBeNull();
    const block = screen.getByTestId('profile-header');
    expect(StyleSheet.flatten(block.props.style).backgroundColor).toBe(colors.gray500);
  });

  it('re-enters the loading state when a newly uploaded cover replaces the old one', async () => {
    const { rerender } = renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );
    await flushMotionProbe();

    act(() => {
      fireEvent(screen.getByTestId('profile-header-cover'), 'load');
    });
    expect(screen.queryByTestId('profile-header-cover-skeleton')).toBeNull();

    // Same provider stack as the initial render — `rerender` replaces the whole
    // tree, so dropping SafeAreaProvider here would strip the insets the cover
    // bleed depends on.
    rerender(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 393, height: 852 },
          insets: { top: 59, left: 0, right: 0, bottom: 34 },
        }}
      >
        <SpotlightThemeProvider>
          <ProfileHeader
            coverUrl="https://cdn.test/covers/user-1.jpg?t=2"
            displayName="Ash Ketchum"
            initials="AK"
          />
        </SpotlightThemeProvider>
      </SafeAreaProvider>,
    );

    expect(screen.getByTestId('profile-header-cover-skeleton')).toBeTruthy();
    await flushMotionProbe();
  });

  it('renders no skeleton at all when the profile has no cover', () => {
    renderHeader(<ProfileHeader displayName="Ash Ketchum" initials="AK" />);

    expect(screen.queryByTestId('profile-header-cover-skeleton')).toBeNull();
    expect(screen.queryByTestId('profile-header-cover')).toBeNull();
    expect(screen.getByTestId('profile-header-cover-placeholder')).toBeTruthy();
  });

  it('caches the cover and cross-fades it in instead of popping', async () => {
    renderHeader(
      <ProfileHeader
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );

    const cover = screen.getByTestId('profile-header-cover');
    // memory-disk keeps the banner network-free after the first fetch, so a
    // relaunch or a tab switch never re-downloads it.
    expect(cover.props.cachePolicy).toBe('memory-disk');
    expect(cover.props.transition).toBeGreaterThan(0);
    await flushMotionProbe();
  });

  it('paints the just-picked local cover immediately instead of a skeleton', () => {
    renderHeader(
      <ProfileHeader
        coverPreviewUri="file:///tmp/picked-cover.jpg"
        coverUrl="https://cdn.test/covers/user-1.jpg"
        displayName="Ash Ketchum"
        initials="AK"
      />,
    );

    const cover = screen.getByTestId('profile-header-cover');
    expect(cover.props.placeholder).toEqual({ uri: 'file:///tmp/picked-cover.jpg' });
    expect(cover.props.placeholderContentFit).toBe('cover');
    // The user is already looking at their own photo — no skeleton over it.
    expect(screen.queryByTestId('profile-header-cover-skeleton')).toBeNull();
  });

  /*
    The field is free text, so whether a value is a LINK is decided here. Every
    value used to render blue inside a `Pressable`, so unopenable text advertised
    a destination and did nothing when tapped.
  */
  describe('the social row', () => {
    it('draws an openable value as a tappable blue link', async () => {
      const onSocialLinkPress = jest.fn();
      renderHeader(
        <ProfileHeader
          displayName="Ash Ketchum"
          initials="AK"
          onSocialLinkPress={onSocialLinkPress}
          socialLink="instagram.com/ash"
        />,
      );

      const row = screen.getByTestId('profile-header-social-link');
      fireEvent.press(row);
      expect(onSocialLinkPress).toHaveBeenCalled();
      expect(screen.queryByTestId('profile-header-social-text')).toBeNull();
      await flushMotionProbe();
    });

    it('draws a value that is not a link as plain, untappable text', async () => {
      const onSocialLinkPress = jest.fn();
      renderHeader(
        <ProfileHeader
          displayName="Ash Ketchum"
          initials="AK"
          onSocialLinkPress={onSocialLinkPress}
          // A bare word: valid to store, impossible to open. Before this it was
          // stored as '' and vanished; now it survives and shows as itself.
          socialLink="instagram"
        />,
      );

      expect(screen.getByText('instagram')).toBeTruthy();
      // The whole point: no link row, so nothing to tap and nothing to promise.
      expect(screen.queryByTestId('profile-header-social-link')).toBeNull();
      expect(screen.getByTestId('profile-header-social-text')).toBeTruthy();
      expect(onSocialLinkPress).not.toHaveBeenCalled();
      await flushMotionProbe();
    });
  });

  it('draws the avatar edit badge only when asked', async () => {
    const onAvatarPress = jest.fn();
    const { rerender } = renderHeader(
      <ProfileHeader displayName="Ash" initials="A" onAvatarPress={onAvatarPress} />,
    );
    expect(screen.queryByTestId('profile-header-avatar-edit-badge')).toBeNull();

    rerender(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 393, height: 852 },
          insets: { top: 59, left: 0, right: 0, bottom: 34 },
        }}
      >
        <SpotlightThemeProvider>
          <ProfileHeader displayName="Ash" initials="A" onAvatarPress={onAvatarPress} showAvatarEditBadge />
        </SpotlightThemeProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('profile-header-avatar-edit-badge')).toBeTruthy();
    fireEvent.press(screen.getByTestId('profile-header-avatar-button'));
    expect(onAvatarPress).toHaveBeenCalledTimes(1);
    await flushMotionProbe();
  });
});
