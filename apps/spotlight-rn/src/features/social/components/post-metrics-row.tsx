import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { ChatBubbleEmpty, Repeat, ShareIos } from 'iconoir-react-native';

import { spacing, Text, useSpotlightTheme } from '@spotlight/design-system';

import { BouncyHeart } from '@/features/social/components/bouncy-heart';

const ICON_SIZE = 20;
// Figma 4299:94944: the repeat glyph is 24pt wide (the other three are 20) and
// all four run a heavier ~1.7pt stroke — iconoir's default 1.5 rendered at 20pt
// showed ~1.25 and read thin.
const ICON_STROKE = 2;
const REPOST_ICON_SIZE = 24;
// Figma 7127:4916: icon and count sit 4pt apart, groups 16pt apart, counts are
// 12pt SemiBold. The tap areas stay big (owner 2026-12-10: counts were hard to
// tap) through hit slop instead of visible space: icon and count split the 4pt
// gap between them, and each group reaches 8pt out, half the 16pt gap.
const COMMENT_ICON_HIT_SLOP = { top: 12, bottom: 12, left: 8, right: 2 } as const;
const COMMENT_COUNT_HIT_SLOP = { top: 12, bottom: 12, left: 2, right: 8 } as const;

export type PostMetricsRowProps = {
  liked: boolean;
  /** Bump when the viewer likes, to bounce the heart. */
  likeBounceKey: number;
  likeCount: number;
  commentCount: number;
  reposted: boolean;
  repostCount: number;
  onToggleLike: () => void;
  /** Tapping the like COUNT opens who liked it; without it the count is part of the like button. */
  onOpenLikes?: () => void;
  onOpenComments: () => void;
  onToggleRepost: () => void;
  onShare: () => void;
  /** White glyphs for the full-screen viewer's black backdrop. */
  onDark?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Prefix for every control's testID. */
  testID: string;
};

/**
 * The like + comment + repost + share row under a post or news article.
 * Presentational: the caller owns the counts and the writes.
 */
export function PostMetricsRow({
  liked,
  likeBounceKey,
  likeCount,
  commentCount,
  reposted,
  repostCount,
  onToggleLike,
  onOpenLikes,
  onOpenComments,
  onToggleRepost,
  onShare,
  onDark = false,
  style,
  testID,
}: PostMetricsRowProps) {
  const theme = useSpotlightTheme();
  const primaryColor = onDark ? theme.colors.gray0 : theme.colors.gray900;
  // Liked = solid red heart (stroke + fill) with a matching count.
  const likeColor = liked ? theme.colors.red500 : primaryColor;
  // Reposted tints stroke + count, but does NOT fill: the repeat glyph is an
  // open path (two arrows), so filling it floods the space between them.
  const repostColor = reposted ? theme.colors.purple500 : primaryColor;

  const likeIcon = (
    <BouncyHeart
      bounceKey={likeBounceKey}
      color={likeColor}
      liked={liked}
      size={ICON_SIZE}
      strokeWidth={ICON_STROKE}
      testID={`${testID}-like-icon`}
    />
  );
  const likeCountText = (
    <Text style={[theme.typography.captionStrong, { color: likeColor }]} testID={`${testID}-like-count`}>
      {likeCount}
    </Text>
  );

  return (
    <View style={[styles.row, style]} testID={`${testID}-metrics`}>
      <View style={styles.left}>
        {onOpenLikes ? (
          // Same split as comments: the thumb likes, the number shows who liked it.
          <View style={styles.item}>
            <Pressable
              accessibilityLabel={liked ? 'Unlike post' : 'Like post'}
              accessibilityRole="button"
              accessibilityState={{ selected: liked }}
              hitSlop={COMMENT_ICON_HIT_SLOP}
              onPress={onToggleLike}
              testID={`${testID}-like-button`}
            >
              {likeIcon}
            </Pressable>
            <Pressable
              accessibilityLabel={`See who liked this, ${likeCount} ${likeCount === 1 ? 'like' : 'likes'}`}
              accessibilityRole="button"
              disabled={likeCount === 0}
              hitSlop={COMMENT_COUNT_HIT_SLOP}
              onPress={onOpenLikes}
                testID={`${testID}-like-count-button`}
            >
              {likeCountText}
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityLabel={liked ? 'Unlike post' : 'Like post'}
            accessibilityRole="button"
            accessibilityState={{ selected: liked }}
            hitSlop={8}
            onPress={onToggleLike}
            style={styles.item}
            testID={`${testID}-like-button`}
          >
            {likeIcon}
            {likeCountText}
          </Pressable>
        )}
        <View style={styles.item}>
          <Pressable
            accessibilityLabel="Add a comment"
            accessibilityRole="button"
            hitSlop={COMMENT_ICON_HIT_SLOP}
            onPress={onOpenComments}
            testID={`${testID}-comment-button`}
          >
            <ChatBubbleEmpty color={primaryColor} height={ICON_SIZE} strokeWidth={ICON_STROKE} width={ICON_SIZE} />
          </Pressable>
          <Pressable
            accessibilityLabel="View comments"
            accessibilityRole="button"
            hitSlop={COMMENT_COUNT_HIT_SLOP}
            onPress={onOpenComments}
            testID={`${testID}-comment-count-button`}
          >
            <Text
              style={[theme.typography.captionStrong, { color: primaryColor }]}
              testID={`${testID}-comment-count`}
            >
              {commentCount}
            </Text>
          </Pressable>
        </View>
        {/*
          An endorsement, not a second copy (`post_reposts`, social_23): the count
          ticks up and the post joins your Activity, but nothing is republished,
          so no copy can outlive the original.
        */}
        <Pressable
          accessibilityLabel={reposted ? 'Undo repost' : 'Repost'}
          accessibilityRole="button"
          accessibilityState={{ selected: reposted }}
          hitSlop={8}
          onPress={onToggleRepost}
          style={styles.item}
          testID={`${testID}-repost-button`}
        >
          <Repeat
            color={repostColor}
            height={REPOST_ICON_SIZE}
            strokeWidth={ICON_STROKE}
            testID={`${testID}-repost-icon`}
            width={REPOST_ICON_SIZE}
          />
          <Text
            style={[theme.typography.captionStrong, { color: repostColor }]}
            testID={`${testID}-repost-count`}
          >
            {repostCount}
          </Text>
        </Pressable>
      </View>
      {/* Private delivery in DMs. It carries an id, so moderation still applies. */}
      <Pressable
        accessibilityLabel="Share post"
        accessibilityRole="button"
        hitSlop={8}
        onPress={onShare}
        style={styles.item}
        testID={`${testID}-share-button`}
      >
        <ShareIos color={primaryColor} height={ICON_SIZE} strokeWidth={ICON_STROKE} width={ICON_SIZE} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  item: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  left: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  row: {
    // Figma 3505:14440 baselines the row on its bottom edge, so the share glyph
    // lines up with the reaction glyphs rather than floating above them.
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
  },
});
