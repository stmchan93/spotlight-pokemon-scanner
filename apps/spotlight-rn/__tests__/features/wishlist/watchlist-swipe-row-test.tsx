import * as Haptics from 'expo-haptics';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { WatchlistSwipeRow } from '@/features/wishlist/components/watchlist-swipe-row';
import {
  resolveWatchlistSwipeRelease,
  watchlistSwipeActionWidth,
  watchlistSwipeArmedSide,
  watchlistSwipeCommitDistance,
  watchlistSwipeCoordinator,
} from '@/features/wishlist/components/watchlist-swipe';

const ROW_WIDTH = 360;
// Closed actions are hidden from accessibility on purpose; query through that.
const hidden = { includeHiddenElements: true } as const;
const COMMIT = watchlistSwipeCommitDistance(ROW_WIDTH);

function renderRow(overrides: Partial<React.ComponentProps<typeof WatchlistSwipeRow>> = {}) {
  const onRemove = jest.fn();
  const onEditTarget = jest.fn();
  const testID = overrides.testID ?? 'row-a';
  render(
    <WatchlistSwipeRow
      hasTarget={false}
      onEditTarget={onEditTarget}
      onRemove={onRemove}
      testID={testID}
      {...overrides}
    >
      <Text>Pikachu</Text>
    </WatchlistSwipeRow>,
  );
  fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { height: 100, width: ROW_WIDTH, x: 0, y: 0 } },
  });
  return { onEditTarget, onRemove, testID };
}

function swipe(testID: string, translations: number[], velocityX = 0) {
  act(() => {
    fireGestureHandler(getByGestureTestId(`${testID}-pan`), [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX: 0 },
      ...translations.map((translationX) => ({ translationX })),
      { state: State.END, translationX: translations[translations.length - 1], velocityX },
    ]);
  });
}

beforeEach(() => {
  watchlistSwipeCoordinator.reset();
  jest.clearAllMocks();
});

describe('watchlist swipe thresholds', () => {
  it('commits only past half the row, and never on a fling alone', () => {
    expect(COMMIT).toBe(ROW_WIDTH / 2);
    expect(resolveWatchlistSwipeRelease(-COMMIT, 0, ROW_WIDTH)).toEqual({ kind: 'commit', side: 'remove' });
    expect(resolveWatchlistSwipeRelease(COMMIT + 1, 0, ROW_WIDTH)).toEqual({ kind: 'commit', side: 'target' });
    expect(resolveWatchlistSwipeRelease(-60, -3000, ROW_WIDTH)).toEqual({ kind: 'open', side: 'remove' });
  });

  it('opens on a partial swipe and closes on a short one or a fling back', () => {
    expect(resolveWatchlistSwipeRelease(-watchlistSwipeActionWidth, 0, ROW_WIDTH)).toEqual({ kind: 'open', side: 'remove' });
    expect(resolveWatchlistSwipeRelease(watchlistSwipeActionWidth, 0, ROW_WIDTH)).toEqual({ kind: 'open', side: 'target' });
    expect(resolveWatchlistSwipeRelease(-20, 0, ROW_WIDTH)).toEqual({ kind: 'close' });
    expect(resolveWatchlistSwipeRelease(-120, 2000, ROW_WIDTH)).toEqual({ kind: 'close' });
    expect(resolveWatchlistSwipeRelease(0, 0, ROW_WIDTH)).toEqual({ kind: 'close' });
  });

  it('arms per side only beyond the commit distance', () => {
    expect(watchlistSwipeArmedSide(-(COMMIT - 1), ROW_WIDTH)).toBeNull();
    expect(watchlistSwipeArmedSide(-COMMIT, ROW_WIDTH)).toBe('remove');
    expect(watchlistSwipeArmedSide(COMMIT, ROW_WIDTH)).toBe('target');
  });

  it('keeps the commit beyond the revealed action on narrow rows', () => {
    expect(watchlistSwipeCommitDistance(200)).toBeGreaterThan(watchlistSwipeActionWidth);
  });
});

describe('WatchlistSwipeRow', () => {
  it('renders children with Remove and Set target labels', () => {
    renderRow();
    expect(screen.getByText('Pikachu')).toBeTruthy();
    expect(screen.getByText('Remove', hidden)).toBeTruthy();
    expect(screen.getByText('Set target', hidden)).toBeTruthy();
    expect(screen.queryByText('Edit target', hidden)).toBeNull();
  });

  it('labels the right action Edit target when a target exists', () => {
    renderRow({ hasTarget: true });
    expect(screen.getByText('Edit target', hidden)).toBeTruthy();
    expect(screen.queryByText('Set target', hidden)).toBeNull();
  });

  it('full swipe left removes, with a haptic tick on arming', () => {
    const { onEditTarget, onRemove, testID } = renderRow();
    swipe(testID, [-60, -(COMMIT + 20)]);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onEditTarget).not.toHaveBeenCalled();
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
  });

  it('full swipe right edits the target', () => {
    const { onEditTarget, onRemove, testID } = renderRow({ hasTarget: true });
    swipe(testID, [60, COMMIT + 20]);
    expect(onEditTarget).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('ticks again when pulled back under the threshold, and does not commit', () => {
    const { onRemove, testID } = renderRow();
    swipe(testID, [-(COMMIT + 20), -20]);
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('partial swipe reveals a tappable Remove; the action is inert while closed', () => {
    const { onRemove, testID } = renderRow();
    fireEvent.press(screen.getByTestId(`${testID}-remove-action`, hidden));
    expect(onRemove).not.toHaveBeenCalled();

    swipe(testID, [-watchlistSwipeActionWidth]);
    expect(watchlistSwipeCoordinator.openRowId()).toBe(testID);
    fireEvent.press(screen.getByTestId(`${testID}-remove-action`, hidden));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('partial swipe right reveals a tappable target action that closes the row', () => {
    const { onEditTarget, testID } = renderRow();
    swipe(testID, [watchlistSwipeActionWidth]);
    fireEvent.press(screen.getByTestId(`${testID}-target-action`, hidden));
    expect(onEditTarget).toHaveBeenCalledTimes(1);
    expect(watchlistSwipeCoordinator.openRowId()).toBeNull();
  });

  it('a tap on the open row closes it instead of passing through', () => {
    const { testID } = renderRow();
    swipe(testID, [-watchlistSwipeActionWidth]);
    fireEvent.press(screen.getByTestId(`${testID}-close-overlay`));
    expect(screen.queryByTestId(`${testID}-close-overlay`)).toBeNull();
    expect(watchlistSwipeCoordinator.openRowId()).toBeNull();
  });

  it('disabled renders children only, with no actions or gesture', () => {
    renderRow({ disabled: true });
    expect(screen.getByText('Pikachu')).toBeTruthy();
    expect(screen.queryByText('Remove', hidden)).toBeNull();
    expect(screen.queryByText('Set target', hidden)).toBeNull();
    expect(() => getByGestureTestId('row-a-pan')).toThrow();
  });
});

describe('watchlistSwipeCoordinator', () => {
  it('keeps one row open and tracks touches for the pager stand-down', () => {
    const closeA = jest.fn();
    watchlistSwipeCoordinator.didOpen('a', closeA);
    watchlistSwipeCoordinator.touchBegan('b');
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(watchlistSwipeCoordinator.isRowTouchActive()).toBe(true);
    watchlistSwipeCoordinator.touchEnded('b');
    expect(watchlistSwipeCoordinator.isRowTouchActive()).toBe(false);

    const closeB = jest.fn();
    watchlistSwipeCoordinator.didOpen('b', closeB);
    watchlistSwipeCoordinator.didOpen('c', jest.fn());
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(watchlistSwipeCoordinator.openRowId()).toBe('c');
  });
});
