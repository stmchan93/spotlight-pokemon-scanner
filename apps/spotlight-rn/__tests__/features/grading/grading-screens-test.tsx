import { bestCardsToGrade, keepMoneyTogether } from '@/features/grading/grading-format';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import {
  MockSpotlightRepository,
  mockCardGradingPlanGrade,
  mockCollectionGradingPlan,
  mockCollectionGradingPlanBestValue,
  type CollectionGradingPlan,
  type CollectionGradingPlanJob,
  type ProEntitlements,
  type SpotlightRepository,
} from '@spotlight/api-client';
import {
  GRADING_REVEAL_MS,
  GradingAnalysisSheet,
  clearGradingAnalysisCache,
} from '@/features/cards/components/grading-analysis-sheet';
import { GradingCollectionActions } from '@/features/grading/components/grading-collection-actions';
import { setCardsToCheckOverride } from '@/features/grading/cards-to-check-flag';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { resetGradingPlanJobs } from '@/features/grading/grading-plan-jobs';
import { __resetProEntitlementsForTests, recheckProEntitlements } from '@/features/monetization/pro-entitlement-store';
import { setPlanGradingPrefer } from '@/features/grading/grading-prefer-store';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));

const push = jest.fn();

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

/** The receipt title reads as one line ("At least an 8"); the grade inside it is the picker. */
function mathTitleText(): string {
  return screen.getByTestId('grading-plan-card-math-title').props.accessibilityLabel as string;
}

function pickGrade(grade: string) {
  fireEvent.press(screen.getByTestId('grading-plan-card-math-grade'));
  fireEvent.press(screen.getByTestId(`grading-plan-card-math-grade-sheet-option-${grade}`));
}

function openCompare() {
  fireEvent.press(screen.getByTestId('grading-plan-card-graders-toggle'));
}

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
  setPlanGradingPrefer('psa');
  resetGradingPlanAvailability();
  resetGradingPlanJobs();
  clearGradingAnalysisCache();
  jest.clearAllMocks();
});

describe('GradingCardScreen', () => {
  it('renders a grade verdict: bars, starred best grader, market and checklist', async () => {
    renderCard(gradingRepository().repository);

    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-card-stats')).toBeNull();
    // The math is on screen without a tap, in place of the facts toggle.
    expect(screen.getByTestId('grading-plan-card-math-graded')).toHaveTextContent('PSA 9 sells for$1,500');
    expect(screen.getByTestId('grading-plan-card-math-raw')).toHaveTextContent('Selling it raw instead−$1,120');
    expect(screen.getByTestId('grading-plan-card-math-fee')).toHaveTextContent('Grading fee (Standard)−$60');
    // $1,500 − $1,120 − $60 − $10 = +$310: the lines add up to the server's net.
    expect(screen.getByTestId('grading-plan-card-math-shipping')).toHaveTextContent('Shipping−$10');
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$310');
    expect(mathTitleText()).toBe('At least a PSA 9');
    expect(screen.getByTestId('grading-plan-card-math-grade')).toHaveTextContent('9');
    expect(screen.queryByTestId('grading-plan-card-facts-toggle')).toBeNull();
    // No chip row and no separate 10 box.
    expect(screen.queryByTestId('grading-plan-card-math10')).toBeNull();
    expect(screen.queryByTestId('grading-plan-card-math-grade-10')).toBeNull();
    // Bars: 10 and 9 make money, the 8 is the first loss, then nothing lower.
    expect(screen.getByTestId('grading-plan-card-outcome-10-net')).toHaveTextContent('+$2,300');
    expect(screen.getByTestId('grading-plan-card-outcome-8-net')).toHaveTextContent('−$210');
    for (const grade of ['7', '6', '5']) {
      expect(screen.queryByTestId(`grading-plan-card-outcome-${grade}`)).toBeNull();
    }
    // Tapping the grade opens the same grades as a sheet.
    fireEvent.press(screen.getByTestId('grading-plan-card-math-grade'));
    expect(screen.getByTestId('grading-plan-card-math-grade-sheet-option-9').props.accessibilityState).toMatchObject({ selected: true });
    for (const grade of ['10', '9', '8']) {
      expect(screen.getByTestId(`grading-plan-card-math-grade-sheet-option-${grade}`)).toBeTruthy();
    }
    expect(screen.queryByTestId('grading-plan-card-math-grade-sheet-option-7')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-card-math-grade-sheet-option-8'));
    expect(mathTitleText()).toBe('At least a PSA 8');
    expect(screen.getByTestId('grading-plan-card-math-graded')).toHaveTextContent('PSA 8 sells for$980');
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You lose−$210');
    pickGrade('10');
    expect(mathTitleText()).toBe("If it's a PSA 10");
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$2,300');
    // PSA wins outright: no hint, no fallback note.
    expect(screen.queryByTestId('grading-plan-card-alternative')).toBeNull();
    expect(screen.queryByTestId('grading-plan-card-fallback')).toBeNull();
    // Compare graders starts collapsed (just the title and chevron); opening it logs once.
    expect(screen.queryByTestId('grading-plan-card-graders-header')).toBeNull();
    expect(screen.getByTestId('grading-plan-card-graders-toggle')).toHaveTextContent(/^Compare graders$/);
    expect(capturePostHogEvent).not.toHaveBeenCalledWith('grading_compare_opened', expect.anything());
    openCompare();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'card' });
    expect(screen.getByTestId('grading-plan-card-graders-toggle')).not.toHaveTextContent(/·/);
    // Inside: a 9 | 10 header, each grader's nets, a star on the verdict's grader.
    expect(screen.getByTestId('grading-plan-card-graders-header')).toHaveTextContent("If it's a 9If it's a 10");
    expect(screen.getByTestId('grading-plan-card-grader-PSA-9')).toHaveTextContent('+$310');
    expect(screen.getByTestId('grading-plan-card-grader-PSA-10')).toHaveTextContent('+$2,300');
    expect(screen.getByTestId('grading-plan-card-grader-TAG-9')).toHaveTextContent('−$60');
    // Tier only when it says something: "Standard" is dropped, "Priority" stays.
    expect(screen.getByTestId('grading-plan-card-grader-CGC')).toHaveTextContent(/^CGC\$55 · 10 business days/);
    expect(screen.getByTestId('grading-plan-card-grader-TAG')).toHaveTextContent(/^TAG Priority/);
    expect(screen.getAllByTestId('grading-plan-card-grader-PSA-best').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('grading-plan-card-grader-CGC-best')).toBeNull();
    expect(screen.queryByTestId('grading-plan-card-graders-best')).toBeNull();
    expect(screen.getByTestId('grading-plan-card-grader-PSA').props.accessibilityState).toMatchObject({ selected: true });

    // Tapping a grader switches the math to its own numbers.
    fireEvent.press(screen.getByTestId('grading-plan-card-grader-CGC'));
    expect(screen.getByTestId('grading-plan-card-grader-CGC').props.accessibilityState).toMatchObject({ selected: true });
    // The 10 pick carries over; CGC offers only 10 and 9.
    expect(mathTitleText()).toBe("If it's a CGC 10");
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$1,480');
    fireEvent.press(screen.getByTestId('grading-plan-card-math-grade'));
    expect(screen.queryByTestId('grading-plan-card-math-grade-sheet-option-8')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-card-math-grade-sheet-option-9'));
    expect(mathTitleText()).toBe('At least a CGC 9');
    expect(screen.getByTestId('grading-plan-card-math-fee')).toHaveTextContent('Grading fee (Standard)−$55');
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$120');
    // Collapsed, the header is just the title.
    openCompare();
    expect(screen.getByTestId('grading-plan-card-graders-toggle')).toHaveTextContent(/^Compare graders$/);
    openCompare();
    fireEvent.press(screen.getByTestId('grading-plan-card-grader-PSA'));
    expect(mathTitleText()).toBe('At least a PSA 9');
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$310');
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
    expect(screen.queryByTestId('grading-plan-card-stats')).toBeNull();
    expect(screen.getByTestId('grading-plan-card-fallback')).toHaveTextContent('Showing CGC calculation as there are no PSA prices for this card');
    expect(screen.getByTestId('grading-plan-card-math-graded')).toHaveTextContent('CGC 9 sells for$52');
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You lose−$26');
    // Sell raw keeps the honest framing.
    expect(mathTitleText()).toBe("If it's a CGC 9");
  });

  it('a grader switch to an 8 pick falls back to that grader\'s 9', async () => {
    renderCard(gradingRepository().repository);
    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    pickGrade('8');
    openCompare();
    fireEvent.press(screen.getByTestId('grading-plan-card-grader-CGC'));
    expect(mathTitleText()).toBe('At least a CGC 9');
  });

  it('skips an unpriced grade in the bars and the picker', async () => {
    const { repository } = gradingRepository({
      getCardGradingPlan: async () => ({
        ...mockCardGradingPlanGrade,
        outcomes: mockCardGradingPlanGrade.outcomes.filter((item) => item.grade !== '10'),
      }),
    });
    renderCard(repository);
    expect(await screen.findByTestId('grading-plan-card-math-grade')).toHaveTextContent('9');
    expect(screen.queryByTestId('grading-plan-card-outcome-10')).toBeNull();
    expect(screen.getByTestId('grading-plan-card-outcome-9')).toBeTruthy();
    fireEvent.press(screen.getByTestId('grading-plan-card-math-grade'));
    expect(screen.queryByTestId('grading-plan-card-math-grade-sheet-option-10')).toBeNull();
    expect(screen.getByTestId('grading-plan-card-math-grade-sheet-option-8')).toBeTruthy();
  });

  it('opens the card page when the card at the top is tapped', async () => {
    renderCard(gradingRepository().repository);
    const summary = await screen.findByTestId('grading-card-summary');
    expect(summary.props.accessibilityRole).toBe('button');
    expect(summary.props.accessibilityHint).toBe('Opens the card page');
    fireEvent.press(summary);
    expect(push).toHaveBeenCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 'sv2-232' } });
  });

  it('keeps the variant when opening the card page', async () => {
    renderWithProviders(
      <GradingCardScreen
        cardId="sv2-232"
        cardNumber="232/193"
        imageUrl={null}
        name="Mega Dragonite"
        onClose={jest.fn()}
        setName="Paldea Evolved"
        source="card"
        variant="Holofoil"
      />,
      { spotlightRepository: gradingRepository().repository },
    );
    fireEvent.press(await screen.findByTestId('grading-card-summary'));
    expect(push).toHaveBeenCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 'sv2-232', variant: 'Holofoil' } });
  });

  it('keeps the facts toggle when there is no math to show', async () => {
    const { repository } = gradingRepository({
      getCardGradingPlan: async () => ({ ...mockCardGradingPlanGrade, outcomes: [] }),
    });
    renderCard(repository);
    fireEvent.press(await screen.findByTestId('grading-plan-card-facts-toggle'));
    expect(screen.getByTestId('grading-plan-card-facts')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-card-math')).toBeNull();
  });

  it('shows the plain tip; tapping it switches the math to that grader', async () => {
    const { repository, spies } = gradingRepository();
    renderCard(repository, 'swsh7-215');
    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(spies.getCardGradingPlan).toHaveBeenCalledWith({ cardId: 'swsh7-215', variant: null });
    const hint = screen.getByTestId('grading-plan-card-alternative');
    expect(hint).toHaveTextContent('CGC makes $180 more and comes back about 6 weeks sooner. Compare ›');

    fireEvent.press(hint);
    expect(screen.getByTestId('grading-plan-card-grader-CGC').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('grading-plan-card-math-total')).toHaveTextContent('You make+$490');
    expect(screen.getByTestId('grading-plan-card-math-graded')).toHaveTextContent(/^CGC 9 sells for/);
    expect(screen.getAllByTestId('grading-plan-card-grader-PSA-best').length).toBeGreaterThan(0);
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_alternative_tapped', { grader: 'CGC', kind: 'both' });
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'card' });
  });

  it('starts on PSA when opened from a fresh plan', async () => {
    const { repository, spies } = gradingRepository();
    renderCard(repository, 'swsh7-215', 'collection');
    expect(await screen.findByText('Grade it at PSA')).toBeTruthy();
    expect(spies.getCardGradingPlan).toHaveBeenCalledWith({ cardId: 'swsh7-215', variant: null });
  });

  it('follows the plan switch when opened from the plan', async () => {
    setPlanGradingPrefer('best');
    const { repository, spies } = gradingRepository();
    renderCard(repository, 'swsh7-215', 'collection');
    expect(await screen.findByText('Grade it at CGC')).toBeTruthy();
    expect(spies.getCardGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCardGradingPlan).toHaveBeenCalledWith({ cardId: 'swsh7-215', variant: null, prefer: 'best' });
    expect(screen.queryByTestId('grading-plan-card-alternative')).toBeNull();
    openCompare();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_compare_opened', { source: 'plan' });
    expect(screen.getByTestId('grading-plan-card-graders-best')).toHaveTextContent('Best for this card: CGC makes the most at a 9 after fees.');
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
    // Grade, Sell raw and Not worth it get chips; Hold does not.
    expect(screen.queryByTestId('grading-plan-chip-hold')).toBeNull();
    expect(screen.getByTestId('grading-plan-chip-skip')).toHaveTextContent('NOT WORTH IT 2');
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
  });

  it('keeps an empty group\'s chip at 0 and says the group is empty', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({
        ...mockCollectionGradingPlan,
        groups: { ...mockCollectionGradingPlan.groups, sell_raw: [] },
        summary: { ...mockCollectionGradingPlan.summary!, sellRawCount: 0 },
      }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-chip-sell_raw')).toHaveTextContent('SELL RAW 0');
    fireEvent.press(screen.getByTestId('grading-plan-chip-sell_raw'));
    expect(screen.getByTestId('grading-plan-group-empty')).toBeTruthy();
  });

  it('leads each row with one value: the gain for GRADE, the raw price for SELL RAW', async () => {
    renderPlan(gradingRepository().repository);
    expect(await screen.findByTestId('grading-plan-row-swsh7-215-value')).toHaveTextContent('+$310');
    expect(screen.getByTestId('grading-plan-row-swsh7-215-caption')).toHaveTextContent("if it's a PSA 9");
    expect(screen.getByTestId('grading-plan-row-swsh7-215-raw')).toHaveTextContent('Raw $420');
    expect(screen.getByTestId('grading-plan-row-swsh7-215-ten')).toHaveTextContent('+$1,295 at a 10');
    // The AI reason and the alternative line live on the card's own screen now.
    expect(screen.queryByText('PSA 9s sell steadily above raw.')).toBeNull();
    expect(screen.queryByText('CGC: +$180 more, back ~6 weeks sooner')).toBeNull();

    fireEvent.press(screen.getByTestId('grading-plan-chip-sell_raw'));
    expect(screen.getByTestId('grading-plan-row-sm7-1-value')).toHaveTextContent('$48');
    expect(screen.getByTestId('grading-plan-row-sm7-1-caption')).toHaveTextContent('grading loses $26');
    expect(screen.getByTestId('grading-plan-row-sm7-1-ten')).toHaveTextContent('a 10 makes +$42');
  });

  it('leaves the 10 line off a row without a 10 price', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({
        ...mockCollectionGradingPlan,
        groups: {
          ...mockCollectionGradingPlan.groups,
          grade: mockCollectionGradingPlan.groups.grade.map((item) => (item.cardId === 'swshp-SWSH176' ? { ...item, netAt10Usd: null } : item)),
        },
      }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-row-swshp-SWSH176-value')).toHaveTextContent('+$35');
    expect(screen.queryByTestId('grading-plan-row-swshp-SWSH176-ten')).toBeNull();
    expect(screen.getByTestId('grading-plan-row-sv2-232-ten')).toHaveTextContent('+$2,010 at a 10');
    expect(screen.queryByTestId('grading-plan-row-sm7-1-raw')).toBeNull();
  });

  it('switches to Best value: refetches with prefer and logs it', async () => {
    const { repository, spies } = gradingRepository();
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(/^4 cards worth grading at PSA/);
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'psa' });

    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlanBestValue.headline)));
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'best' });
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_grader_pref_changed', { prefer: 'best' });
  });

  it('always reopens on PSA, even after Best Value Grader last time', async () => {
    const first = gradingRepository();
    renderPlan(first.repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(/^4 cards worth grading at PSA/);
    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    await waitFor(() => expect(first.spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'best' }));
    screen.unmount();

    const second = gradingRepository();
    renderPlan(second.repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(/^4 cards worth grading at PSA/);
    expect(second.spies.getCollectionGradingPlan).toHaveBeenCalledTimes(1);
    expect(second.spies.getCollectionGradingPlan).toHaveBeenCalledWith({ prefer: 'psa' });
    expect(screen.getByTestId('grading-plan-prefer-psa').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('falls back to group lengths without a summary (older server)', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({ ...mockCollectionGradingPlan, summary: null, headline: '' }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-chip-sell_raw')).toHaveTextContent('SELL RAW 2');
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
    expect(await screen.findByText('Nothing worth grading right now')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-checked-count')).toHaveTextContent('87 cards checked');
    expect(screen.getByTestId('grading-plan-chip-grade')).toHaveTextContent('GRADE 0');
    // No GRADE rows: it opens on the first tab that has cards.
    expect(screen.getByTestId('grading-plan-chip-sell_raw').props.accessibilityState).toMatchObject({ selected: true });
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

    it('shows the queued line (place in line only past 1), keeps polling, then runs', async () => {
      const queued = (queuePosition: number | null): CollectionGradingPlanJob => ({
        ...runningJob(0, 120, null), status: 'queued', queuePosition,
      });
      const startCollectionGradingPlanJob = jest.fn(async () => queued(2));
      const getCollectionGradingPlanJob = jest.fn()
        .mockResolvedValueOnce(queued(1))
        .mockResolvedValueOnce(queued(null))
        .mockResolvedValueOnce(runningJob(20, 120, partialPlan));
      const { repository } = gradingRepository({ startCollectionGradingPlanJob, getCollectionGradingPlanJob });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-queued'))
        .toHaveTextContent("You're in line (2 plans ahead of you). Your plan starts in a moment.");
      expect(screen.getByTestId('grading-plan-progress')).toBeTruthy();
      expect(screen.queryByTestId('grading-plan-checked')).toBeNull();

      await tick(2000);
      expect(screen.getByTestId('grading-plan-queued')).toHaveTextContent("You're in line. Your plan starts in a moment.");
      await tick(2000);
      expect(screen.getByTestId('grading-plan-queued')).toHaveTextContent("You're in line. Your plan starts in a moment.");
      await tick(2000);
      expect(getCollectionGradingPlanJob).toHaveBeenCalledTimes(3);
      expect(screen.queryByTestId('grading-plan-queued')).toBeNull();
      expect(screen.getByTestId('grading-plan-checked')).toHaveTextContent('Checked 20 of 120 cards');
    });

    it('keeps the rotating lines while queued, ending on "you can leave"', async () => {
      const queued: CollectionGradingPlanJob = { ...runningJob(0, 900, null), status: 'queued', queuePosition: 1 };
      const { repository } = gradingRepository({
        startCollectionGradingPlanJob: async () => queued,
        getCollectionGradingPlanJob: async () => queued,
      });
      renderPlan(repository);
      expect(await screen.findByTestId('grading-plan-queued')).toBeTruthy();
      await tick(3600 * 10);
      expect(screen.getByText("You can leave this page. Your plan will be ready when you're back.")).toBeTruthy();
      expect(screen.getByTestId('grading-plan-queued')).toBeTruthy();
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

describe('Best cards to grade', () => {
  beforeEach(() => setCardsToCheckOverride(true));
  afterEach(() => setCardsToCheckOverride(null));

  const entitlements = (pro: boolean, paywallEnabled = true): ProEntitlements => ({
    pro,
    source: pro ? 'grant' : null,
    expiresAt: null,
    paywallEnabled,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 0, priceAlertCards: 0 },
  });
  const gradeRows = mockCollectionGradingPlan.groups.grade.map((row) => ({ ...row, nineIsThin: false }));
  const withGrade = (grade: CollectionGradingPlan['groups']['grade']): CollectionGradingPlan => ({
    ...mockCollectionGradingPlan, groups: { ...mockCollectionGradingPlan.groups, grade },
  });

  function renderPlan(repository: SpotlightRepository) {
    return renderWithProviders(
      <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} rawCardCount={87} source="collection" />,
      { spotlightRepository: repository },
    );
  }
  const rowOrder = () => screen.getAllByTestId(/^grading-plan-row-.*-value$/)
    .map((node) => (node.props.testID as string).replace(/^grading-plan-row-(.*)-value$/, '$1'));

  beforeEach(() => __resetProEntitlementsForTests());
  afterAll(() => __resetProEntitlementsForTests());

  it('switched off: Pro keeps the plan page as it was', async () => {
    setCardsToCheckOverride(null);
    renderPlan(gradingRepository({ getEntitlements: async () => entitlements(true) }).repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
    expect(screen.getByText('Plan my grading')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-best-total')).toBeNull();
    expect(screen.queryByText('Could be worth it')).toBeNull();
  });

  it('Pro: approved title and header, ranked by profit at a PSA 9, tabs and graders still there', async () => {
    renderPlan(gradingRepository({ getEntitlements: async () => entitlements(true) }).repository);
    expect(await screen.findByTestId('grading-plan-best-total')).toHaveTextContent(keepMoneyTogether('About +$465'));
    expect(screen.getByText('Best cards to grade')).toBeTruthy();
    // The mock's Celebi has a thin 9: listed, not counted.
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent('3 cards worth grading');
    expect(screen.getByTestId('grading-plan-best-note')).toHaveTextContent('If each gets a PSA 9, after fees and shipping');
    expect(rowOrder()).toEqual(['swsh7-215', 'sv2-232', 'swshp-SWSH176', 'xyp-111']);
    expect(screen.queryByTestId('grading-plan-unlock')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-chip-sell_raw'));
    expect(screen.getByTestId('grading-plan-row-sm7-1')).toBeTruthy();
    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-best-note')).toHaveTextContent('If each gets a 9, after fees and shipping'));
  });

  it('free on a gated account: today\'s title, headline, order and unlock row', async () => {
    const gated = { ...withGrade(gradeRows.slice(0, 3)), locked: { count: 1, expectedProfitUsd: 22 } };
    renderPlan(gradingRepository({
      getEntitlements: async () => entitlements(false), getCollectionGradingPlan: async () => gated,
    }).repository);
    expect(await screen.findByTestId('grading-plan-unlock')).toBeTruthy();
    expect(screen.getByText('Plan my grading')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
    expect(screen.queryByTestId('grading-plan-best-total')).toBeNull();
    expect(rowOrder()).toEqual(['sv2-232', 'swsh7-215', 'swshp-SWSH176']);
  });

  it('paywall off: only the title changes', async () => {
    renderPlan(gradingRepository({ getEntitlements: async () => entitlements(false, false) }).repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlan.headline));
    expect(screen.getByText('Best cards to grade')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-best-total')).toBeNull();
    expect(rowOrder()[0]).toBe('sv2-232');
  });

  it('after buying, the page they left stays up until the full plan replaces it', async () => {
    const gated = { ...withGrade(gradeRows.slice(0, 3)), locked: { count: 1, expectedProfitUsd: 22 } };
    let pro = false;
    let finish: (job: CollectionGradingPlanJob) => void = () => {};
    const startCollectionGradingPlanJob = jest.fn()
      .mockResolvedValueOnce(doneJob(gated))
      .mockImplementationOnce(() => new Promise<CollectionGradingPlanJob>((resolve) => { finish = resolve; }));
    const { repository } = gradingRepository({
      getEntitlements: async () => entitlements(pro),
      refreshEntitlements: async () => entitlements(true),
      startCollectionGradingPlanJob,
    });
    renderPlan(repository);
    fireEvent.press(await screen.findByTestId('grading-plan-chip-sell_raw'));
    await screen.findByText('Plan my grading');
    pro = true;
    await act(async () => {
      await recheckProEntitlements(repository, 'anonymous');
    });
    expect(startCollectionGradingPlanJob).toHaveBeenCalledTimes(2);
    // Same tab, same rows, no blank page while it rebuilds.
    expect(screen.getByTestId('grading-plan-row-sm7-1')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-progress')).toBeTruthy();
    // A partial total is never shown.
    expect(screen.queryByTestId('grading-plan-best-total')).toBeNull();
    await act(async () => finish(doneJob(mockCollectionGradingPlan, 'job-2')));
    expect(screen.getByTestId('grading-plan-row-sm7-1')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-best-total')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-progress')).toBeNull();
  });

  it('a thin 9 price: listed last as "Could be worth it", out of the count and the total', async () => {
    // Umbreon would otherwise rank first (+$310).
    const thin = withGrade(gradeRows.map((row) => (row.cardId === 'swsh7-215' ? { ...row, nineIsThin: true } : row)));
    renderPlan(gradingRepository({
      getEntitlements: async () => entitlements(true), getCollectionGradingPlan: async () => thin,
    }).repository);
    expect(await screen.findByTestId('grading-plan-best-total')).toHaveTextContent(keepMoneyTogether('About +$177'));
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent('3 cards worth grading');
    expect(rowOrder()).toEqual(['sv2-232', 'swshp-SWSH176', 'xyp-111', 'swsh7-215']);
    expect(screen.getByTestId('grading-plan-row-swsh7-215-value')).toHaveTextContent('Could be worth it');
    expect(screen.queryByTestId('grading-plan-row-swsh7-215-caption')).toBeNull();
    expect(screen.queryByTestId('grading-plan-row-swsh7-215-ten')).toBeNull();
  });

  it('only thin 9 prices: says so with no dollar total', () => {
    const best = bestCardsToGrade(withGrade(gradeRows.slice(0, 2).map((row) => ({ ...row, nineIsThin: true }))));
    expect(best).toMatchObject({ title: '2 cards could be worth grading', total: null, note: null });
    expect(best?.rows).toHaveLength(2);
  });

  it('counts and totals only cards that pay at a 9; other graders rank after PSA in PSA mode', () => {
    const [dragonite, umbreon, hoopa, celebi] = gradeRows as [typeof gradeRows[0], typeof gradeRows[0], typeof gradeRows[0], typeof gradeRows[0]];
    const mixed = bestCardsToGrade(withGrade([{ ...dragonite, netAt9Usd: null }, { ...umbreon, grader: 'CGC' }, celebi, hoopa]));
    expect(mixed?.rows.map((row) => row.cardId)).toEqual([hoopa.cardId, celebi.cardId, umbreon.cardId, dragonite.cardId]);
    expect(mixed).toMatchObject({ title: '3 cards worth grading', total: 'About +$367', note: 'If each gets a 9, after fees and shipping' });
    expect(bestCardsToGrade(withGrade([umbreon]))).toMatchObject({
      title: '1 card worth grading', note: 'If it gets a PSA 9, after fees and shipping',
    });
    expect(bestCardsToGrade(withGrade([]))).toBeNull();
    expect(bestCardsToGrade({ ...mockCollectionGradingPlan, locked: { count: 1, expectedProfitUsd: null } })).toBeNull();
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
