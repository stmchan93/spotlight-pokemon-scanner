import { Image } from 'expo-image';
import { EditPencil, Link } from 'iconoir-react-native';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Avatar, Text, borderWidths, radii, useSpotlightTheme } from '@spotlight/design-system';

import { VerifiedSeal } from '@/features/profile/components/verified-seal';
import { normalizeSocialLink } from '@/features/profile/social-link';

type ProfileHeaderProps = {
  displayName: string;
  handle?: string | null;
  /**
   * The person's name under the @handle. Home's own hero drops it (Figma
   * 6642:5964: handle, then the link); default keeps it for other callers.
   */
  showDisplayName?: boolean;
  initials: string;
  isVerified?: boolean;
  /**
   * Optional row rendered INSIDE the cover overlay, directly under the bio —
   * the public profile's FOLLOW / MESSAGE pair (Figma 4157:74954). Own-profile
   * callers omit it.
   */
  actionRow?: ReactNode;
  bio?: string | null;
  /** Own profile only: with no bio, show the "Add a short bio" prompt that calls this. */
  onAddBioPress?: () => void;
  /** Own profile only: tapping your avatar opens Edit profile. Absent = not tappable. */
  onAvatarPress?: () => void;
  /** Own profile, new tab layout: a small edit badge on the avatar (Facebook-style). */
  showAvatarEditBadge?: boolean;
  socialLink?: string | null;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  /**
   * On-device URI for a cover the user just picked (the resized JPEG that was
   * uploaded). The remote `coverUrl` is a cold GCS fetch that takes seconds on
   * first paint, but these exact bytes are already on disk — handing them over
   * lets the banner paint immediately and cross-fade to the remote copy once it
   * is cached. Omit it (the normal case) and the skeleton covers the wait.
   */
  coverPreviewUri?: string | null;
  followerCount?: number;
  followingCount?: number;
  reputation?: number;
  onSocialLinkPress?: () => void;
  onFollowersPress?: () => void;
  onFollowingPress?: () => void;
  /**
   * Distance from the header's visible top (below the status bar) to the top of
   * the avatar. Screens pass this so the avatar keeps a fixed gap below the
   * floating nav bubbles. Defaults to the Figma resting position.
   */
  avatarTop?: number;
  testID?: string;
};

// Overlay header (Figma 6502:7657): all profile content renders over the
// full-bleed cover. Geometry is the frame's, measured below the status bar.
//
// THE BLOCK IS SIZED BY ITS CONTENT, not by this number. It was a fixed 286
// with the content absolutely filling it, which meant a profile with NO BIO
// still reserved the bio's two lines — an empty band of cover photo between the
// stats row and the tab bar that read as a layout bug (owner's friend,
// 2026-09-11). The content is in normal flow now, so the block is exactly as
// tall as what is in it and every optional row (bio, social link, action row)
// pays for itself only when present. This survives as the FLOOR, so a sparse
// profile still gets a cover worth looking at rather than a letterbox.
// 253 puts the floor's sheet top at Figma 7104:36196's y296 on a 59pt inset.
const MIN_CONTENT_HEIGHT = 253;
const DEFAULT_AVATAR_TOP = 66;
const AVATAR_SIZE = 80;
const AVATAR_EDIT_BADGE_SIZE = 24;
const AVATAR_EDIT_GLYPH_SIZE = 14;
/**
 * The lip IS the 16pt gap Figma 4157:74399 draws between the sheet's top edge
 * and the tab labels — `PageTabs` adds no padding of its own on these screens.
 * The old 22 stacked with the bar's former 16 into ~38 of dead white above
 * "Collection". 16 also lets the 16pt corner radius span the full lip.
 */
const SHEET_LIP_HEIGHT = 16;

/**
 * How far the white sheet (the tab-bar wrapper, `radii.xl` top corners) laps
 * the cover. The cover runs this far under the sheet's top edge so the rounded
 * corners finish over the PHOTO: a continuous 20pt corner curves for ~1.5x its
 * radius, and with only the 16pt lip its last ~1pt of curve fell below the
 * cover's bottom edge, leaving a 1px step at the left and right corners (design
 * review 2026-11-16). The extra lap is hidden under the sheet — the visible
 * geometry (sheet top, label gap, content gap) is unchanged.
 */
export const PROFILE_SHEET_OVERLAP = SHEET_LIP_HEIGHT * 2;
/** Cover hidden under the sheet beyond the designed lip. */
const COVER_TUCK = PROFILE_SHEET_OVERLAP - SHEET_LIP_HEIGHT;

/**
 * Where the white sheet under a resting profile header begins, from the top of
 * the screen. Other cover-and-sheet tabs (Events) start their sheet on the same
 * line so switching tabs doesn't make it jump.
 */
export function profileHeaderSheetTop(insetsTop: number): number {
  return insetsTop + MIN_CONTENT_HEIGHT - SHEET_LIP_HEIGHT;
}
/**
 * Visible gap between the last thing in the header and the tab bar's labels.
 *
 * Measured to what the user SEES: the sheet lip is drawn over the block's last
 * `SHEET_LIP_HEIGHT`, so the padding has to clear the lip before any of it
 * counts. Used only when there is no action row — that row brings its own
 * Figma-specified spacing (4157:74906). 16 per Figma 7104:36196 (bio ends
 * y280, sheet at y296; owner 2026-12-06).
 */
const CONTENT_BOTTOM_GAP = 16;

const COVER_TRANSITION_MS = 180;

export function ProfileHeader({
  displayName,
  handle,
  showDisplayName = true,
  initials,
  isVerified = false,
  actionRow,
  bio,
  onAddBioPress,
  onAvatarPress,
  showAvatarEditBadge = false,
  socialLink,
  avatarUrl,
  coverUrl,
  coverPreviewUri,
  followerCount,
  followingCount,
  reputation,
  onSocialLinkPress,
  onFollowersPress,
  onFollowingPress,
  avatarTop = DEFAULT_AVATAR_TOP,
  testID = 'profile-header',
}: ProfileHeaderProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();

  const [settledCoverUrl, setSettledCoverUrl] = useState<string | null>(null);
  // The scrim SVG keeps its first size when the block grows later (the LIVE pill
  // arrives after mount), leaving bare photo; size it from the block's own layout.
  const [blockHeight, setBlockHeight] = useState(0);

  const handleCoverSettled = useCallback(() => {
    setSettledCoverUrl(coverUrl ?? null);
  }, [coverUrl]);

  const hasPreview = typeof coverPreviewUri === 'string' && coverPreviewUri.length > 0;
  const isCoverLoading = Boolean(coverUrl) && !hasPreview && settledCoverUrl !== coverUrl;
  const isSocialLinkOpenable = normalizeSocialLink(socialLink) !== null;

  return (
    <View
      style={[
        styles.block,
        {
          minHeight: MIN_CONTENT_HEIGHT + COVER_TUCK + insets.top,
          // Ground under the scrim before the photo decodes, or with no cover
          // (Figma 4134:50938).
          backgroundColor: theme.colors.gray500,
        },
      ]}
      onLayout={({ nativeEvent }) => setBlockHeight(Math.round(nativeEvent.layout.height))}
      testID={testID}
    >
      {coverUrl ? (
        <>
          <Image
            accessibilityIgnoresInvertColors
            cachePolicy="memory-disk"
            contentFit="cover"
            onError={handleCoverSettled}
            onLoad={handleCoverSettled}
            placeholder={hasPreview ? { uri: coverPreviewUri as string } : undefined}
            placeholderContentFit="cover"
            priority="high"
            recyclingKey={coverUrl}
            source={{ uri: coverUrl }}
            style={StyleSheet.absoluteFill}
            testID={`${testID}-cover`}
            transition={COVER_TRANSITION_MS}
          />
          {isCoverLoading ? <CoverSkeleton testID={`${testID}-cover-skeleton`} /> : null}
        </>
      ) : (
        <View style={StyleSheet.absoluteFill} testID={`${testID}-cover-placeholder`} />
      )}

      <Svg
        key={blockHeight}
        height={blockHeight > 0 ? blockHeight : '100%'}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        testID={`${testID}-scrim`}
        width="100%"
      >
        <Defs>
          <LinearGradient id="profileScrim" x1="0" x2="0" y1="0" y2="1">
            {/* Figma 6502:7661 "Header Overlay": clear at the top, solid black
                at the bottom; the 50% stop sits 70% up from the bottom. */}
            <Stop offset="0" stopColor="#666666" stopOpacity="0" />
            <Stop offset="0.3" stopColor="#414141" stopOpacity="0.5" />
            <Stop offset="1" stopColor="#000000" stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#profileScrim)" height="100%" width="100%" />
      </Svg>

      <View
        style={[
          styles.content,
          {
            paddingHorizontal: theme.layout.pageGutter,
            paddingTop: insets.top + avatarTop,
            // The action row carries its own bottom spacing; without one this is
            // what holds the tab bar off the stats row.
            paddingBottom: actionRow ? 0 : PROFILE_SHEET_OVERLAP + CONTENT_BOTTOM_GAP,
          },
        ]}
        testID={`${testID}-content`}
      >
        <View style={styles.identityRow}>
          {/* No ring: the white border read as a sticker over the cover photo.
              The 1pt inset keeps Figma 6502:7763's 82pt slot. */}
          <Pressable
            accessibilityLabel={onAvatarPress ? 'Edit profile' : undefined}
            accessibilityRole={onAvatarPress ? 'button' : undefined}
            disabled={!onAvatarPress}
            onPress={onAvatarPress}
            style={({ pressed }) => [styles.avatarSlot, pressed ? styles.avatarPressed : null]}
            testID={`${testID}-avatar-button`}
          >
            <Avatar
              initials={initials}
              size={AVATAR_SIZE}
              testID={`${testID}-avatar`}
              uri={avatarUrl}
            />
            {showAvatarEditBadge ? (
              <View
                pointerEvents="none"
                style={[
                  styles.avatarEditBadge,
                  { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200 },
                ]}
                testID={`${testID}-avatar-edit-badge`}
              >
                <EditPencil
                  color={theme.colors.gray900}
                  height={AVATAR_EDIT_GLYPH_SIZE}
                  width={AVATAR_EDIT_GLYPH_SIZE}
                />
              </View>
            ) : null}
          </Pressable>
          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <Text
                numberOfLines={1}
                style={[theme.typography.titleMedium, { color: theme.colors.gray0 }]}
                testID={`${testID}-name`}
              >
                {/* Figma 5938:21730: the @handle leads (no "@"), the person's name sits under it. */}
                {handle || displayName}
              </Text>
              {isVerified ? (
                <VerifiedSeal size={20} testID={`${testID}-verified`} />
              ) : null}
            </View>

            {showDisplayName && handle && displayName ? (
              <Text
                style={[theme.typography.body, { color: theme.colors.gray100 }]}
                testID={`${testID}-display-name`}
              >
                {displayName.toUpperCase()}
              </Text>
            ) : null}

            {socialLink ? (
              isSocialLinkOpenable ? (
                <Pressable
                  onPress={onSocialLinkPress}
                  style={styles.socialRow}
                  testID={`${testID}-social-link`}
                >
                  <Link color={theme.colors.blue100} height={20} width={20} />
                  <Text
                    numberOfLines={1}
                    style={[theme.typography.label, { color: theme.colors.blue100 }]}
                  >
                    {socialLink}
                  </Text>
                </Pressable>
              ) : (
                <View style={styles.socialRow} testID={`${testID}-social-text`}>
                  <Text
                    numberOfLines={1}
                    style={[theme.typography.label, { color: theme.colors.gray300 }]}
                  >
                    {socialLink}
                  </Text>
                </View>
              )
            ) : null}
          </View>
        </View>

        <View style={styles.statsRow}>
          <StatText
            count={followerCount ?? 0}
            label="Followers"
            onPress={onFollowersPress}
            testID={`${testID}-followers`}
          />
          <StatText
            count={followingCount ?? 0}
            label="Following"
            onPress={onFollowingPress}
            testID={`${testID}-following`}
          />
          <StatText count={reputation ?? 0} label="Fame" testID={`${testID}-reputation`} />
        </View>

        {bio ? (
          <Text
            numberOfLines={2}
            // A written bio keeps its own casing (Figma 5938:32715); only the
            // placeholder prompt below reads in capitals.
            style={[theme.typography.labelLight, styles.bio, styles.bioWritten, { color: theme.colors.gray0 }]}
            testID={`${testID}-bio`}
          >
            {bio}
          </Text>
        ) : onAddBioPress ? (
          <Pressable accessibilityRole="button" onPress={onAddBioPress} testID={`${testID}-bio-placeholder`}>
            <Text style={[theme.typography.labelLight, styles.bio, { color: theme.colors.gray0 }]}>
              Add a short bio. Tell collectors what you chase, sell, or trade.
            </Text>
          </Pressable>
        ) : null}
        {actionRow ? <View style={styles.actionRowSlot}>{actionRow}</View> : null}
      </View>

      {/*
        The white sheet lip that used to render here moved onto the tab-bar
        wrapper in both consumer screens: they pull the bar's rounded, opaque
        16pt top band up over this block's bottom edge, and a lip under it was
        invisible dead paint. `PROFILE_SHEET_OVERLAP` is that overlap, which
        the bottom padding and the action row's bottom margin must clear.
      */}
    </View>
  );
}

function CoverSkeleton({ testID }: { testID?: string }) {
  const theme = useSpotlightTheme();

  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const pulse = useSharedValue(1);

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (!cancelled) {
          setReduceMotion(value);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReduceMotion(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (reduceMotion !== false) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [pulse, reduceMotion]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, pulseStyle, { backgroundColor: theme.colors.gray700 }]}
      testID={testID}
    />
  );
}

function StatText({
  count,
  label,
  onPress,
  testID,
}: {
  count: number;
  label: string;
  onPress?: () => void;
  testID?: string;
}) {
  const theme = useSpotlightTheme();

  const content = (
    <Text style={[theme.typography.label, { color: theme.colors.gray0 }]}>
      <Text>{count}</Text> {label.toUpperCase()}
    </Text>
  );

  if (onPress) {
    return (
      <Pressable onPress={onPress} testID={testID}>
        {content}
      </Pressable>
    );
  }

  return <View testID={testID}>{content}</View>;
}

const styles = StyleSheet.create({
  actionRowSlot: {
    // 20 above AND below the Follow/Message row (Figma 4157:74906). The
    // VISIBLE gap below is measured to the white sheet's top edge — and the
    // 22pt sheet lip is drawn absolutely OVER the block's last 22pt, so the
    // margin must clear the lip first or the sheet swallows the buttons.
    marginBottom: PROFILE_SHEET_OVERLAP + 20,
    marginTop: 20,
  },
  avatarSlot: {
    padding: 1,
  },
  // Bottom-right of the 82pt slot, overlapping the avatar's edge.
  avatarEditBadge: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: borderWidths.containerRule,
    bottom: 0,
    height: AVATAR_EDIT_BADGE_SIZE,
    justifyContent: 'center',
    position: 'absolute',
    right: 0,
    width: AVATAR_EDIT_BADGE_SIZE,
  },
  avatarPressed: {
    opacity: 0.7,
  },
  bio: {
    marginTop: 8,
  },
  bioWritten: {
    textTransform: 'none',
  },
  block: {
    overflow: 'hidden',
    width: '100%',
  },
  /*
    In FLOW, not absolutely filling the block — that is what lets the block
    shrink to fit a profile with no bio. The cover and the scrim stay absolute
    behind it and stretch to whatever height this ends up being; this renders
    after both, so it paints on top without needing a z-index.
  */
  content: {
    width: '100%',
  },
  identity: {
    flex: 1,
    gap: 4,
  },
  identityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  nameRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  socialRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 12,
  },
});
