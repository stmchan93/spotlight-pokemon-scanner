import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, StyleSheet } from 'react-native';

import {
  MockSpotlightRepository,
  type GradingCandidates,
  type GradingCandidatesHeadline,
  type MockGradingCandidatesFixtureName,
} from '@spotlight/api-client';
import {
  GradingCollectionActions,
  gradingCountBucket,
  gradingNudgeLabel,
  type GradingNudgeOptions,
} from '@/features/grading/components/grading-collection-actions';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { PENDING_REFRESH_DELAYS_MS, resetGradingCandidates } from '@/features/grading/use-grading-candidates';
import { createDevRepository } from '@/dev/dev-repository';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
let mockIsGuest = false;
jest.mock('@/providers/auth-provider', () => {
  const actual = jest.requireActual('@/providers/auth-provider');
  return { ...actual, useAuth: () => ({ ...actual.useAuth(), isGuest: mockIsGuest }) };
});

// The placeholder PNGs live outside jest's src-only `@/` alias.
jest.mock('@/dev/dev-fixtures', () => ({ devImageUriForUrl: (url: string) => url }));

const TODAY = 'Grade my collection';

async function fixture(name: MockGradingCandidatesFixtureName): Promise<GradingCandidates> {
  const mock = new MockSpotlightRepository();
  mock.gradingAgentEnabled = true;
  mock.setGradingCandidatesFixture(name);
  return (await mock.getGradingCandidates())!;
}

function withHeadline(data: GradingCandidates, headline: Partial<GradingCandidatesHeadline>): GradingCandidates {
  return { ...data, headline: { ...data.headline, ...headline } };
}

let bumpCollection: () => void = () => undefined;
function CollectionBump() {
  bumpCollection = useAppServices().refreshData;
  return null;
}

function setup(read: () => Promise<GradingCandidates | null>, options: Partial<GradingNudgeOptions> = {}) {
  const getGradingCandidates = jest.fn(read);
  const onOpenPlan = jest.fn();
  const onOpenCandidates = jest.fn();
  const onOpenScanner = jest.fn();
  const base: GradingNudgeOptions = {
    hideMoney: false, isCollectionLoaded: true, isVisible: true, onOpenCandidates, onOpenScanner, ...options,
  };
  const node = (nudge: Partial<GradingNudgeOptions> = {}) => (
    <>
      <CollectionBump />
      <GradingCollectionActions nudge={{ ...base, ...nudge }} onOpenPlan={onOpenPlan} rawCardCount={5} />
    </>
  );
  const view = renderWithProviders(node(), { spotlightRepository: createTestSpotlightRepository({ getGradingCandidates }) });
  return {
    getGradingCandidates,
    onOpenPlan,
    onOpenCandidates,
    onOpenScanner,
    update: (nudge: Partial<GradingNudgeOptions>) => view.rerender(node(nudge)),
  };
}

const button = () => screen.getByTestId('collection-plan-grading');
const showsLabel = (label: string) => waitFor(() => expect(button()).toHaveTextContent(label));
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  mockIsGuest = false;
  (capturePostHogEvent as jest.Mock).mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  resetGradingCandidates();
  resetGradingPlanAvailability();
});

describe('copy', () => {
  it('follows the headline kind', async () => {
    const money = await fixture('money');
    expect(gradingNudgeLabel(withHeadline(money, { totalUpToUsd: 6379 }), false)).toBe('Make up to $6,379 more by grading');
    expect(gradingNudgeLabel(withHeadline(money, { totalUpToUsd: 1234567.6 }), false)).toBe('Make up to $1,234,568 more by grading');
    expect(gradingNudgeLabel(await fixture('single'), false)).toBe('1 card could be worth grading');
    expect(gradingNudgeLabel(await fixture('single_thin'), false)).toBe('2 cards could be worth grading');
    expect(gradingNudgeLabel(await fixture('scan_more'), false)).toBe('Scan more cards to find ones worth grading');
    expect(gradingNudgeLabel(await fixture('caught_up'), false)).toBe('Your grading results');
  });

  it('uses the count when money has no positive total, or balances are hidden', async () => {
    const money = await fixture('money');
    const count = '5 cards could be worth grading';
    for (const totalUpToUsd of [null, 0, -5, 0.2]) {
      expect(gradingNudgeLabel(withHeadline(money, { totalUpToUsd }), false)).toBe(count);
    }
    expect(gradingNudgeLabel(money, true)).toBe(count);
  });

  it('buckets counts roughly', () => {
    expect([0, 1, 2, 4, 5, 9, 10, 24, 25, 400].map(gradingCountBucket))
      .toEqual(['0', '1', '2-4', '2-4', '5-9', '5-9', '10-24', '10-24', '25+', '25+']);
  });
});

describe('tap', () => {
  it.each(['money', 'single', 'caught_up'] as const)('%s opens the list', async (name) => {
    const data = await fixture(name);
    const { onOpenCandidates, onOpenPlan, onOpenScanner } = setup(async () => data);
    await showsLabel(gradingNudgeLabel(data, false));
    fireEvent.press(button());
    expect(onOpenCandidates).toHaveBeenCalledTimes(1);
    expect(onOpenPlan).not.toHaveBeenCalled();
    expect(onOpenScanner).not.toHaveBeenCalled();
  });

  it('scan_more opens the scanner', async () => {
    const data = await fixture('scan_more');
    const { onOpenCandidates, onOpenScanner } = setup(async () => data);
    await showsLabel('Scan more cards to find ones worth grading');
    fireEvent.press(button());
    expect(onOpenScanner).toHaveBeenCalledTimes(1);
    expect(onOpenCandidates).not.toHaveBeenCalled();
  });

  it('is the same button and list with no check limit (Pro, or no paywall)', async () => {
    const data = { ...(await fixture('money')), checks: { used: 9, limit: null } };
    const { onOpenCandidates } = setup(async () => data);
    await showsLabel('Make up to $6,379 more by grading');
    fireEvent.press(button());
    expect(onOpenCandidates).toHaveBeenCalledTimes(1);
  });
});

describe("today's button is kept", () => {
  it('while loading, in a row that never wraps or changes height', async () => {
    const data = await fixture('scan_more');
    let answer: (value: GradingCandidates) => void = () => undefined;
    const { onOpenCandidates, onOpenPlan } = setup(() => new Promise((resolve) => { answer = resolve; }));
    expect(button()).toHaveTextContent(TODAY);
    const pillStyle = () => StyleSheet.flatten(button().props.style);
    const before = pillStyle();
    expect(screen.getByText(TODAY).props.numberOfLines).toBe(1);
    // The old plan's free rows would give answers away.
    fireEvent.press(button());
    expect(onOpenCandidates).toHaveBeenCalledTimes(1);
    expect(onOpenPlan).not.toHaveBeenCalled();

    await act(async () => answer(data));
    expect(screen.getByText('Scan more cards to find ones worth grading').props.numberOfLines).toBe(1);
    expect(pillStyle()).toEqual(before);
  });

  it.each([
    ['an older server', 'plan', async () => null],
    ['a failed read', 'list', async () => { throw new Error('offline'); }],
  ])('on %s, opening the %s', async (_name, opens, read) => {
    const { getGradingCandidates, onOpenCandidates, onOpenPlan } = setup(read);
    await waitFor(() => expect(getGradingCandidates).toHaveBeenCalled());
    await flush();
    expect(button()).toHaveTextContent(TODAY);
    fireEvent.press(button());
    expect(onOpenPlan).toHaveBeenCalledTimes(opens === 'plan' ? 1 : 0);
    expect(onOpenCandidates).toHaveBeenCalledTimes(opens === 'list' ? 1 : 0);
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });

  it('while the server has found nothing yet; asks again, then stops', async () => {
    jest.useFakeTimers();
    const data = await fixture('pending');
    const { getGradingCandidates, onOpenCandidates, onOpenScanner } = setup(async () => ({ ...data }));
    await flush();
    expect(button()).toHaveTextContent(TODAY);
    fireEvent.press(button());
    expect(onOpenCandidates).toHaveBeenCalledTimes(1);
    expect(onOpenScanner).not.toHaveBeenCalled();
    for (const delay of [...PENDING_REFRESH_DELAYS_MS, 120_000, 120_000]) {
      await act(async () => { await jest.advanceTimersByTimeAsync(delay); });
    }
    expect(getGradingCandidates).toHaveBeenCalledTimes(1 + PENDING_REFRESH_DELAYS_MS.length);
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });
});

describe('reads', () => {
  it('waits for the collection', async () => {
    const data = await fixture('money');
    const { getGradingCandidates, update } = setup(async () => data, { isCollectionLoaded: false });
    await flush();
    expect(getGradingCandidates).not.toHaveBeenCalled();
    update({ isCollectionLoaded: true });
    await showsLabel('Make up to $6,379 more by grading');
    expect(getGradingCandidates).toHaveBeenCalledTimes(1);
  });

  it('never reads for a guest', async () => {
    mockIsGuest = true;
    const { getGradingCandidates } = setup(() => fixture('money'));
    await flush();
    expect(getGradingCandidates).not.toHaveBeenCalled();
    expect(button()).toHaveTextContent(TODAY);
  });

  it('rereads when cards change, and holds that read while the page is not in front', async () => {
    const data = await fixture('money');
    const { getGradingCandidates, update } = setup(async () => data);
    await showsLabel('Make up to $6,379 more by grading');
    await act(async () => bumpCollection());
    expect(getGradingCandidates).toHaveBeenCalledTimes(2);

    update({ isVisible: false });
    await act(async () => bumpCollection());
    expect(getGradingCandidates).toHaveBeenCalledTimes(2);
    expect(button()).toHaveTextContent('Make up to $6,379 more by grading');

    update({ isVisible: true });
    await flush();
    expect(getGradingCandidates).toHaveBeenCalledTimes(3);
  });

  it('rereads on coming back after a while, not on a quick hop', async () => {
    const data = await fixture('money');
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const { getGradingCandidates, update } = setup(async () => data);
    await showsLabel('Make up to $6,379 more by grading');
    for (const [time, reads] of [[1_010_000, 1], [1_100_000, 2]]) {
      update({ isVisible: false });
      now.mockReturnValue(time);
      update({ isVisible: true });
      await flush();
      expect(getGradingCandidates).toHaveBeenCalledTimes(reads);
    }
  });

  it.each(['hidden page', 'backgrounded app'])('stops asking on a %s', async (how) => {
    jest.useFakeTimers();
    const data = await fixture('pending');
    // Reassigned, not spied: restoring a spy on RN's AppState mock leaves it returning undefined.
    const original = AppState.addEventListener;
    const listeners: ((state: string) => void)[] = [];
    AppState.addEventListener = ((_type: string, handler: (state: string) => void) => {
      listeners.push(handler);
      return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener;
    try {
      const { getGradingCandidates, update } = setup(async () => ({ ...data }));
      await flush();
      if (how === 'hidden page') {
        update({ isVisible: false });
      } else {
        act(() => listeners.forEach((listener) => listener('background')));
      }
      await act(async () => { await jest.advanceTimersByTimeAsync(300_000); });
      expect(getGradingCandidates).toHaveBeenCalledTimes(1);
    } finally {
      AppState.addEventListener = original;
    }
  });
});

describe('dev screens', () => {
  it.each([
    ['money', 'money', 0], ['single', 'single', 0], ['scan_more', 'scan_more', 0],
    ['caught_up', 'caught_up', 3], ['pending', 'scan_more', 0], ['over_limit', 'money', 3],
  ] as const)('%s is served to a free user', async (gradingCandidates, kind, used) => {
    const repository = await createDevRepository({ grading: true, gradingCandidates, proGate: true });
    const data = await repository.getGradingCandidates();
    expect(data?.headline.kind).toBe(kind);
    expect(data?.checks).toEqual({ used, limit: 3 });
    expect(data?.pending).toBe(gradingCandidates === 'pending');
  });

  it.each([[true, false], [false, true]])('the whole collection: gated %s, plan sent %s', async (proGate, sent) => {
    const dev = await createDevRepository({ grading: true, gradingCandidates: 'collection', proGate });
    const data = await dev.getGradingCandidates();
    expect(data?.collection?.worthCount).toBe(4);
    expect(data?.collection?.plan != null).toBe(sent);
  });
});

describe('analytics', () => {
  it('reports once per appearance: kind and bucket, never dollars', async () => {
    const data = await fixture('money');
    const { update } = setup(async () => data);
    await showsLabel('Make up to $6,379 more by grading');
    await act(async () => bumpCollection());
    expect(capturePostHogEvent).toHaveBeenCalledTimes(1);
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_nudge_shown', { kind: 'money', count_bucket: '5-9' });

    update({ isVisible: false });
    update({ isVisible: true });
    await flush();
    expect(capturePostHogEvent).toHaveBeenCalledTimes(2);
  });
});
