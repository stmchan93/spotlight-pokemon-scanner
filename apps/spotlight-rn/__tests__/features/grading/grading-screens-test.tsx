import AsyncStorage from '@react-native-async-storage/async-storage';
import { keepMoneyTogether } from '@/features/grading/grading-format';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import {
  MockSpotlightRepository,
  mockCollectionGradingPlan,
  mockCollectionGradingPlanBestValue,
  type CollectionGradingPlan,
  type CollectionGradingPlanJob,
  type SpotlightRepository,
} from '@spotlight/api-client';
import {
  GRADING_REVEAL_MS,
  GradingAnalysisSheet,
  clearGradingAnalysisCache,
} from '@/features/cards/components/grading-analysis-sheet';
import { GradingCollectionActions } from '@/features/grading/components/grading-collection-actions';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { resetGradingPlanJobs } from '@/features/grading/grading-plan-jobs';
import { gradingPreferStorageKey, resetGradingPreferForTests } from '@/features/grading/grading-prefer-store';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));

const push = jest.fn();

// On-device storage, so the plan's switch persists across mounts like a device would.
let mockStorage: Record<string, string> = {};
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) => mockStorage[key] ?? null);
jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
  mockStorage[key] = value;
});

/** The stock mock with the grading agent on, behind the test wrapper. */
function gradingRepository(overrides: Partial<SpotlightRepository> = {}) {
  const base = new MockSpotlightRepository();
  base.gradingAgentEnabled = true;
  const spies = {
    getCardGradingPlan: jest.fn((query: Parameters<SpotlightRepository['getCardGradingPlan']>[0]) => base.getCardGradingPlan(query)),
    getCollectionGradingPlan: jest.fn((query?: Parameters<SpotlightRepository['getCollectionGradingPlan']>[0]) => base.getCollectionGradingPlan(query)),
  };
  // Unless a test drives the job itself, the job is done at once with whatever
  // getCollectionGradingPlan answers (null = no job routes, so the screen falls back).
  const getPlan = overrides.getCollectionGradingPlan ?? spies.getCollectionGradingPlan;
  const startCollectionGradingPlanJob = jest.fn(async (query?: Parameters<SpotlightRepository['startCollectionGradingPlanJob']>[0]) => {
    const plan = await getPlan(query);
    return plan ? doneJob(plan, `job-${query?.prefer ?? 'psa'}`) : null;
  });
  return {
    repository: createTestSpotlightRepository({ ...spies, startCollectionGradingPlanJob, ...overrides }),
    spies,
  };
}

function doneJob(plan: CollectionGradingPlan, jobId = 'job-1'): CollectionGradingPlanJob {
  return { jobId, status: 'done', checked: plan.checkedCount, total: plan.checkedCount, plan };
}

function runningJob(checked: number, total: number, plan: CollectionGradingPlan | null, jobId = 'job-1'): CollectionGradingPlanJob {
  return { jobId, status: 'running', checked, total, plan };
}

const partialPlan: CollectionGradingPlan = {
  ...mockCollectionGradingPlan,
  checkedCount: 50,
  headline: '1 card worth grading at PSA · about +$120',
  groups: { ...mockCollectionGradingPlan.groups, grade: mockCollectionGradingPlan.groups.grade.slice(0, 1) },
  summary: null,
};

function renderCard(repository: SpotlightRepository, cardId = 'sv2-232', source: 'card' | 'collection' = 'card') {
  return renderWithProviders(
    <GradingCardScreen
      cardId={cardId}
      cardNumber="232/193"
      imageUrl={null}
      name="Mega Dragonite"
      onClose={jest.fn()}
      onOpenCardPage={jest.fn()}
      setName="Paldea Evolved"
      source={source}
      variant={null}
    />,
    { spotlightRepository: repository },
  );
}

beforeEach(() => {
  (useRouter as jest.Mock).mockReturnValue({ push, replace: jest.fn(), back: jest.fn() });
});

afterEach(() => {
  mockStorage = {};
  resetGradingPreferForTests();
  resetGradingPlanAvailability();
  resetGradingPlanJobs();
  clearGradingAnalysisCache();
  jest.clearAllMocks();
});

describe('GradingCardScreen', () => {
  it('renders a grade verdict: bars, starred best grader, market and checklist', async () => {
    renderCard(gradingRepository().repository);

    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-card-stats')).toHaveTextContent(/Needs 9\+/);
    expect(screen.queryByTestId('grading-plan-card-facts')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-card-facts-toggle'));
    expect(screen.getByTestId('grading-plan-card-facts')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-card-outcome-10-net')).toHaveTextContent('+$2,300');
    expect(screen.getByTestId('grading-plan-card-outcome-8-net')).toHaveTextContent('−$210');
    // PSA wins outright: no hint, no fallback note.
    expect(screen.queryByTestId('grading-plan-card-alternative')).toBeNull();
    expect(screen.queryByTestId('grading-plan-card-fallback')).toBeNull();
    // Compare graders starts collapsed.
    expect(screen.queryByTestId('grading-plan-card-grader-PSA')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-card-graders-toggle'));
    expect(screen.getAllByTestId('grading-plan-card-grader-PSA-best').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('grading-plan-card-grader-CGC-best')).toBeNull();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'card' });
    fireEvent.press(screen.getByTestId('grading-plan-card-graders-toggle'));
    expect(screen.queryByTestId('grading-plan-card-grader-PSA')).toBeNull();
    expect(within(screen.getByTestId('grading-plan-card-market')).getByText('Graded price up 6% over 3 months')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_plan_opened', { source: 'card' });

    // Checklist items are local toggles.
    const check = screen.getByTestId('grading-plan-card-check-0');
    expect(check.props.accessibilityState).toEqual({ checked: false });
    fireEvent.press(check);
    expect(screen.getByTestId('grading-plan-card-check-0').props.accessibilityState).toEqual({ checked: true });
  });

  it('renders the sell-raw verdict with the no-PSA fallback note', async () => {
    renderCard(gradingRepository().repository, 'sm7-1');
    expect(await screen.findByText('Sell it raw')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-card-stats')).toHaveTextContent(/Needs 10/);
    expect(screen.getByTestId('grading-plan-card-fallback')).toHaveTextContent('No PSA prices for this card — showing CGC');
  });

  it('shows the alternative hint; tapping it opens Compare graders', async () => {
    const { repository, spies } = gradingRepository();
    renderCard(repository, 'swsh7-215');
    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(spies.getCardGradingPlan).toHaveBeenCalledWith({ cardId: 'swsh7-215', variant: null });
    const hint = screen.getByTestId('grading-plan-card-alternative');
    expect(hint).toHaveTextContent('CGC: +$180 more, back ~6 weeks sooner');
    expect(screen.queryByTestId('grading-plan-card-grader-CGC')).toBeNull();

    fireEvent.press(hint);
    expect(screen.getByTestId('grading-plan-card-grader-CGC')).toBeTruthy();
    expect(screen.getAllByTestId('grading-plan-card-grader-PSA-best').length).toBeGreaterThan(0);
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_alternative_tapped', { grader: 'CGC', kind: 'both' });
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'card' });
  });

  it('follows the plan switch when opened from the plan', async () => {
    mockStorage[gradingPreferStorageKey('anonymous')] = 'best';
    const { repository, spies } = gradingRepository();
    renderCard(repository, 'swsh7-215', 'collection');
    expect(await screen.findByText('Grade it at CGC')).toBeTruthy();
    expect(spies.getCardGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCardGradingPlan).toHaveBeenCalledWith({ cardId: 'swsh7-215', variant: null, prefer: 'best' });
    expect(screen.queryByTestId('grading-plan-card-alternative')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-card-graders-toggle'));
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'plan' });
  });

  it('opens chat with the card loaded and a starter question', async () => {
    renderCard(gradingRepository().repository);
    fireEvent.press(await screen.findByTestId('grading-plan-card-ask'));
    const href = push.mock.calls[0][0] as { pathname: string; params: Record<string, string> };
    expect(href.pathname).toBe('/assistant');
    expect(JSON.parse(href.params.page)).toMatchObject({ kind: 'card', params: { card_id: 'sv2-232', grader: 'PSA' } });
    expect(href.params.prompt).toContain('Why grade my Mega Dragonite (Paldea Evolved 232/193) at PSA?');
  });

  it('has no submission controls', async () => {
    renderCard(gradingRepository().repository);
    expect(await screen.findByTestId('grading-plan-card-ask')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-card-add')).toBeNull();
    expect(screen.queryByText(/submission/i)).toBeNull();
  });

  it('says so when there is no plan, and retries after an error', async () => {
    const getCardGradingPlan = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(null);
    renderCard(gradingRepository({ getCardGradingPlan }).repository);
    fireEvent.press(await screen.findByTestId('grading-card-retry'));
    expect(await screen.findByTestId('grading-card-unavailable')).toBeTruthy();
  });
});

describe('card page sheet', () => {
  function renderSheet(repository: SpotlightRepository) {
    return renderWithProviders(
      <GradingAnalysisSheet
        animated={false}
        cardId="sv2-232"
        cardName="Mega Dragonite"
        cardNumber="232/193"
        game="pokemon"
        onClose={jest.fn()}
        setName="Paldea Evolved"
        variant="Holofoil"
        visible
      />,
      { spotlightRepository: repository },
    );
  }

  it('shows "Should I grade this?" when the plan endpoint answers', async () => {
    renderSheet(gradingRepository().repository);
    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(screen.getByText('✦ Should I grade this?')).toBeTruthy();
    expect(screen.queryByTestId('grading-analysis-sheet-ask')).toBeNull();
  });

  it('keeps the Worth grading? analysis on an older server (plan 404 → null)', async () => {
    const { repository } = gradingRepository({ getCardGradingPlan: async () => null });
    renderSheet(repository);
    expect(await screen.findByTestId('grading-analysis-sheet-result')).toBeTruthy();
    expect(screen.getByText('✦ Worth grading?')).toBeTruthy();
  });

  it('falls back to the analysis when the plan route fails', async () => {
    const { repository } = gradingRepository({ getCardGradingPlan: async () => { throw new Error('500'); } });
    renderSheet(repository);
    expect(await screen.findByTestId('grading-analysis-sheet-result')).toBeTruthy();
    expect(GRADING_REVEAL_MS).toBeGreaterThan(0);
  });
});

describe('GradingPlanScreen', () => {
  function renderPlan(repository: SpotlightRepository) {
    const onOpenCard = jest.fn();
    renderWithProviders(
      <GradingPlanScreen
        onClose={jest.fn()}
        onOpenCard={onOpenCard}
        rawCardCount={87}
        source="collection"
      />,
      { spotlightRepository: repository },
    );
    return { onOpenCard };
  }

  it('rotates the progress lines and ends on "you can leave"', () => {
    jest.useFakeTimers();
    try {
      const getCollectionGradingPlan = jest.fn(() => new Promise<typeof mockCollectionGradingPlan>(() => {}));
      const { repository } = gradingRepository({ getCollectionGradingPlan });
      renderPlan(repository);
      expect(screen.getByText('Checking 87 cards · 5 graders…')).toBeTruthy();
      act(() => jest.advanceTimersByTime(3600));
      expect(screen.getByText('Comparing graded prices to raw…')).toBeTruthy();
      act(() => jest.advanceTimersByTime(3600 * 10));
      expect(screen.getByText("You can leave this page. Your plan will be ready when you're back.")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows the progress line, then the headline and the GRADE rows only', async () => {
    let resolve: (value: typeof mockCollectionGradingPlan) => void = () => {};
    const getCollectionGradingPlan = jest.fn(() => new Promise<typeof mockCollectionGradingPlan>((done) => { resolve = done; }));
    const { repository } = gradingRepository({ getCollectionGradingPlan });
    const { onOpenCard } = renderPlan(repository);
    expect(screen.getByText('Checking 87 cards · 5 graders…')).toBeTruthy();
    // The fetch waits for the stored switch.
    await waitFor(() => expect(getCollectionGradingPlan).toHaveBeenCalledWith({ prefer: 'psa' }));

    await act(async () => resolve(mockCollectionGradingPlan));
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether('4 cards worth grading at PSA · about +$462'));
    expect(screen.getByTestId('grading-plan-group-grade')).toBeTruthy();
    for (const row of mockCollectionGradingPlan.groups.grade) {
      expect(screen.getByTestId(`grading-plan-row-${row.cardId}`)).toBeTruthy();
    }
    expect(screen.queryByTestId('grading-plan-row-sm7-1')).toBeNull();
    expect(screen.queryByTestId('grading-plan-row-mcdonalds25-16')).toBeNull();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_plan_generated', { checked_count: 87, grade_count: 4, prefer: 'psa' });

    fireEvent.press(screen.getByTestId('grading-plan-row-sv2-232'));
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'sv2-232', action: 'grade' }));
  });

  it('filters by the summary chips, single-select, Grade by default', async () => {
    const { repository } = gradingRepository();
    const { onOpenCard } = renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-chip')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-chip-grade')).toHaveTextContent('GRADE 4');
    expect(screen.getByTestId('grading-plan-chip-sell_raw')).toHaveTextContent('SELL RAW 2');
    expect(screen.getByTestId('grading-plan-chip-hold')).toHaveTextContent('HOLD 1');
    expect(screen.getByTestId('grading-plan-chip-skip')).toHaveTextContent('SKIP 2');
    expect(screen.getByTestId('grading-plan-chip-grade').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.queryByTestId('grading-plan-start-with')).toBeNull();
    expect(screen.queryByTestId('grading-plan-review')).toBeNull();

    fireEvent.press(screen.getByTestId('grading-plan-chip-sell_raw'));
    expect(screen.getByTestId('grading-plan-chip-sell_raw').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('grading-plan-chip-grade').props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByTestId('grading-plan-row-sm7-1')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-row-sv2-232')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-row-sm7-1'));
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'sm7-1', action: 'sell_raw' }));

    // Skip lists right away: no collapsed section any more.
    fireEvent.press(screen.getByTestId('grading-plan-chip-skip'));
    expect(screen.getByTestId('grading-plan-row-mcdonalds25-16')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-row-sm7-1')).toBeNull();
  });

  it('keeps an empty group\'s chip at 0 and says the group is empty', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({
        ...mockCollectionGradingPlan,
        groups: { ...mockCollectionGradingPlan.groups, hold: [] },
        summary: { ...mockCollectionGradingPlan.summary!, holdCount: 0 },
      }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-chip-hold')).toHaveTextContent('HOLD 0');
    fireEvent.press(screen.getByTestId('grading-plan-chip-hold'));
    expect(screen.getByTestId('grading-plan-group-empty')).toBeTruthy();
  });

  it('shows a row\'s alternative line in PSA mode', async () => {
    renderPlan(gradingRepository().repository);
    expect(await screen.findByTestId('grading-plan-row-swsh7-215-alternative')).toHaveTextContent('CGC: +$180 more, back ~6 weeks sooner');
    expect(screen.queryByTestId('grading-plan-row-sv2-232-alternative')).toBeNull();
  });

  it('switches to Best value: refetches with prefer, remembers it, and logs it', async () => {
    const { repository, spies } = gradingRepository();
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(/^4 cards worth grading at PSA/);
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'psa' });

    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlanBestValue.headline)));
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'best' });
    expect(screen.queryByTestId('grading-plan-row-swsh7-215-alternative')).toBeNull();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_grader_pref_changed', { prefer: 'best' });
    expect(mockStorage[gradingPreferStorageKey('anonymous')]).toBe('best');
  });

  it('opens with the remembered switch, fetching once', async () => {
    mockStorage[gradingPreferStorageKey('anonymous')] = 'best';
    const { repository, spies } = gradingRepository();
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlanBestValue.headline));
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledWith({ prefer: 'best' });
    expect(screen.getByTestId('grading-plan-prefer-best').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('falls back to group lengths without a summary (older server)', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({ ...mockCollectionGradingPlan, summary: null, headline: '' }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-chip-skip')).toHaveTextContent('SKIP 2');
    // Older-server headline: the package's profit.
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether('Grade 4 cards → about +$342 after fees'));
  });

  it('says plainly when nothing is worth grading', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({
        ...mockCollectionGradingPlan,
        headline: '',
        groups: { ...mockCollectionGradingPlan.groups, grade: [] },
        summary: { gradeCount: 0, sellRawCount: 1, holdCount: 1, skipCount: 2, expectedProfitUsd: null, grader: null },
        suggestedSubmission: null,
      }),
    });
    renderPlan(repository);
    expect(await screen.findByText('Nothing worth grading right now. We checked 87 cards.')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-chip-grade')).toHaveTextContent('GRADE 0');
    expect(screen.getByTestId('grading-plan-group-empty')).toBeTruthy();
    fireEvent.press(screen.getByTestId('grading-plan-chip-sell_raw'));
    expect(screen.getByTestId('grading-plan-row-sm7-1')).toBeTruthy();
  });

  describe('background job', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function tick(ms: number) {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
    }

    it('polls every 2s: progress and the partial plan, then the final plan', async () => {
      const startCollectionGradingPlanJob = jest.fn(async () => runningJob(0, 120, null));
      const getCollectionGradingPlanJob = jest.fn()
        .mockResolvedValueOnce(runningJob(50, 120, partialPlan))
        .mockResolvedValueOnce(doneJob({ ...mockCollectionGradingPlan, checkedCount: 120 }));
      const { repository, spies } = gradingRepository({ startCollectionGradingPlanJob, getCollectionGradingPlanJob });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-checked')).toHaveTextContent('Checked 0 of 120 cards');
      expect(startCollectionGradingPlanJob).toHaveBeenCalledWith({ prefer: 'psa' });
      expect(screen.getByText('Checking 120 cards · 5 graders…')).toBeTruthy();

      await tick(2000);
      expect(getCollectionGradingPlanJob).toHaveBeenCalledWith('job-1');
      expect(screen.getByTestId('grading-plan-checked')).toHaveTextContent('Checked 50 of 120 cards');
      expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(partialPlan.headline));
      expect(screen.getByTestId('grading-plan-progress')).toBeTruthy();

      await tick(2000);
      expect(screen.queryByTestId('grading-plan-checked')).toBeNull();
      expect(screen.queryByTestId('grading-plan-progress')).toBeNull();
      expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
      expect(capturePostHogEvent).toHaveBeenCalledWith('grading_plan_generated', { checked_count: 120, grade_count: 4, prefer: 'psa' });
      expect(spies.getCollectionGradingPlan).not.toHaveBeenCalled();
      await tick(10000);
      expect(getCollectionGradingPlanJob).toHaveBeenCalledTimes(2);
    });

    it('keeps the rotating lines while running, ending on "you can leave"', async () => {
      const { repository } = gradingRepository({
        startCollectionGradingPlanJob: async () => runningJob(0, 900, null),
        getCollectionGradingPlanJob: async () => runningJob(100, 900, partialPlan),
      });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-checked')).toBeTruthy();
      await tick(3600 * 10);
      expect(screen.getByText("You can leave this page. Your plan will be ready when you're back.")).toBeTruthy();
      expect(screen.getByTestId('grading-plan-checked')).toHaveTextContent('Checked 100 of 900 cards');
    });

    it('stops polling on unmount and rejoins the same job when reopened', async () => {
      const startCollectionGradingPlanJob = jest.fn(async () => runningJob(0, 300, null, 'job-big'));
      const getCollectionGradingPlanJob = jest.fn(async () => runningJob(150, 300, partialPlan, 'job-big'));
      const { repository } = gradingRepository({ startCollectionGradingPlanJob, getCollectionGradingPlanJob });
      const first = renderWithProviders(
        <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />,
        { spotlightRepository: repository },
      );
      expect(await screen.findByTestId('grading-plan-checked')).toHaveTextContent('Checked 0 of 300 cards');
      first.unmount();
      await tick(10000);
      expect(getCollectionGradingPlanJob).not.toHaveBeenCalled();

      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-checked')).toHaveTextContent('Checked 150 of 300 cards');
      expect(getCollectionGradingPlanJob).toHaveBeenCalledWith('job-big');
      expect(startCollectionGradingPlanJob).toHaveBeenCalledTimes(1);
    });

    it('starts again when the remembered job is gone', async () => {
      const startCollectionGradingPlanJob = jest.fn()
        .mockResolvedValueOnce(runningJob(0, 10, null, 'old'))
        .mockResolvedValueOnce(doneJob(mockCollectionGradingPlan, 'new'));
      const getCollectionGradingPlanJob = jest.fn(async () => null);
      const { repository } = gradingRepository({ startCollectionGradingPlanJob, getCollectionGradingPlanJob });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-checked')).toBeTruthy();
      await tick(2000);
      expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
      expect(startCollectionGradingPlanJob).toHaveBeenCalledTimes(2);
    });

    it('shows the retry card when the job fails, and retry starts a new one', async () => {
      const startCollectionGradingPlanJob = jest.fn()
        .mockResolvedValueOnce({ ...runningJob(0, 10, null), status: 'failed', error: 'Grading plan failed. Please try again.' })
        .mockResolvedValueOnce(doneJob(mockCollectionGradingPlan, 'job-2'));
      const { repository } = gradingRepository({ startCollectionGradingPlanJob });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-error')).toBeTruthy();
      fireEvent.press(screen.getByTestId('grading-plan-retry'));
      expect(await screen.findByTestId('grading-plan-headline')).toBeTruthy();
      expect(startCollectionGradingPlanJob).toHaveBeenCalledTimes(2);
    });
  });

  it('falls back to the one-shot read when the job routes 404, and stays supported', async () => {
    const { repository, spies } = gradingRepository({ startCollectionGradingPlanJob: async () => null });
    renderWithProviders(
      <>
        <GradingCollectionActions onOpenPlan={jest.fn()} rawCardCount={5} />
        <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />
      </>,
      { spotlightRepository: repository },
    );
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledWith({ prefer: 'psa' });
    expect(screen.getByTestId('collection-plan-grading')).toBeTruthy();
  });

  it('shows not-available on an older server', async () => {
    const { repository } = gradingRepository({ getCollectionGradingPlan: async () => null });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-unavailable')).toBeTruthy();
  });
});

describe('Collection grading actions', () => {
  function renderActions(rawCardCount: number) {
    const onOpenPlan = jest.fn();
    renderWithProviders(<GradingCollectionActions onOpenPlan={onOpenPlan} rawCardCount={rawCardCount} />);
    return { onOpenPlan };
  }

  it('shows "Grade my collection" with raw cards, and no Submission pill', () => {
    const { onOpenPlan } = renderActions(5);
    expect(screen.getByTestId('collection-plan-grading')).toHaveTextContent('Grade my collection');
    fireEvent.press(screen.getByTestId('collection-plan-grading'));
    expect(onOpenPlan).toHaveBeenCalled();
    expect(screen.queryByTestId('collection-submission-pill')).toBeNull();
  });

  it('hides with no raw cards', () => {
    renderActions(0);
    expect(screen.queryByTestId('collection-grading-actions')).toBeNull();
  });

  it('hides once the plan endpoint 404s', async () => {
    const { repository } = gradingRepository({ getCollectionGradingPlan: async () => null });
    renderWithProviders(
      <>
        <GradingCollectionActions onOpenPlan={jest.fn()} rawCardCount={5} />
        <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />
      </>,
      { spotlightRepository: repository },
    );
    expect(screen.getByTestId('collection-plan-grading')).toBeTruthy();
    expect(await screen.findByTestId('grading-plan-unavailable')).toBeTruthy();
    expect(screen.queryByTestId('collection-plan-grading')).toBeNull();
  });
});
