import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import {
  MockSpotlightRepository,
  SpotlightRepositoryRequestError,
  mockCollectionGradingPlan,
  type SpotlightRepository,
} from '@spotlight/api-client';
import { GradingAnalysisSheet, clearGradingAnalysisCache } from '@/features/cards/components/grading-analysis-sheet';
import {
  COLLECTION_PLAN_LIMIT_COPY,
  GRADING_CHECKS_LIMIT_COPY,
  gradingCheckLimitMessage,
} from '@/features/grading/grading-format';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { resetGradingPlanJobs } from '@/features/grading/grading-plan-jobs';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));

const SERVER_COPY = "You've used today's 10 grading checks and questions. Try again tomorrow.";

function checksLimit() {
  return new SpotlightRepositoryRequestError(SERVER_COPY, 'request_failed', 429, 'daily_limit');
}

function collectionLimit() {
  return new SpotlightRepositoryRequestError(COLLECTION_PLAN_LIMIT_COPY, 'request_failed', 429, 'collection_plan_daily_limit');
}

function repository(overrides: Partial<SpotlightRepository>) {
  const base = new MockSpotlightRepository();
  base.gradingAgentEnabled = true;
  return createTestSpotlightRepository({
    getCardGradingPlan: (query) => base.getCardGradingPlan(query),
    getCollectionGradingPlan: (query) => base.getCollectionGradingPlan(query),
    ...overrides,
  });
}

beforeEach(() => {
  (useRouter as jest.Mock).mockReturnValue({ push: jest.fn(), replace: jest.fn(), back: jest.fn() });
});

afterEach(() => {
  resetGradingPlanAvailability();
  resetGradingPlanJobs();
  clearGradingAnalysisCache();
  jest.clearAllMocks();
});

describe('daily caps (no paywall)', () => {
  it('maps only the daily_limit 429 to the grading copy', () => {
    expect(gradingCheckLimitMessage(checksLimit())).toBe(SERVER_COPY);
    expect(gradingCheckLimitMessage(new SpotlightRepositoryRequestError('', 'request_failed', 429, 'daily_limit')))
      .toBe(GRADING_CHECKS_LIMIT_COPY);
    expect(gradingCheckLimitMessage(collectionLimit())).toBeNull();
    expect(gradingCheckLimitMessage(new SpotlightRepositoryRequestError('busy', 'request_failed', 503))).toBeNull();
    expect(gradingCheckLimitMessage(new Error('offline'))).toBeNull();
  });

  it('card page Grade sheet: says today\'s checks are used, without the analysis fallback', async () => {
    const getCardGradingAnalysis = jest.fn(async () => { throw checksLimit(); });
    renderWithProviders(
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
      { spotlightRepository: repository({ getCardGradingPlan: async () => { throw checksLimit(); }, getCardGradingAnalysis }) },
    );
    expect(await screen.findByTestId('grading-analysis-sheet-limit')).toHaveTextContent(SERVER_COPY);
    expect(getCardGradingAnalysis).not.toHaveBeenCalled();
    expect(screen.queryByTestId('grading-analysis-sheet-error')).toBeNull();
  });

  it('"Should I grade this?": shows the limit card, not the error', async () => {
    renderWithProviders(
      <GradingCardScreen
        cardId="sv2-232"
        cardNumber="232/193"
        imageUrl={null}
        name="Mega Dragonite"
        onClose={jest.fn()}
        setName="Paldea Evolved"
        source="card"
        variant={null}
      />,
      { spotlightRepository: repository({ getCardGradingPlan: async () => { throw checksLimit(); } }) },
    );
    expect(await screen.findByTestId('grading-card-limit')).toHaveTextContent(SERVER_COPY, { exact: false });
    expect(screen.queryByTestId('grading-card-error')).toBeNull();
  });

  it('Grade my collection: a second run with no plan shows "once a day"', async () => {
    renderWithProviders(
      <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />,
      { spotlightRepository: repository({ startCollectionGradingPlanJob: async () => { throw collectionLimit(); } }) },
    );
    expect(await screen.findByTestId('grading-plan-limit')).toHaveTextContent(COLLECTION_PLAN_LIMIT_COPY, { exact: false });
    expect(screen.queryByTestId('grading-plan-error')).toBeNull();
  });

  it('Grade my collection: past the cap, today\'s earlier plan shows with the notice', async () => {
    renderWithProviders(
      <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />,
      {
        spotlightRepository: repository({
          startCollectionGradingPlanJob: async () => ({
            jobId: 'daily-limit-2026-12-01',
            status: 'done',
            checked: mockCollectionGradingPlan.checkedCount,
            total: mockCollectionGradingPlan.checkedCount,
            plan: mockCollectionGradingPlan,
            dailyLimit: { message: COLLECTION_PLAN_LIMIT_COPY, resetsAt: '2026-12-02T00:00:00Z' },
          }),
        }),
      },
    );
    expect(await screen.findByTestId('grading-plan-limit-notice')).toHaveTextContent(COLLECTION_PLAN_LIMIT_COPY);
    expect(screen.getByTestId('grading-plan-ready')).toBeTruthy();
    // Same mode as the plan: no "showing …" line.
    expect(screen.queryByTestId('grading-plan-limit-mode')).toBeNull();
  });

  it('Grade my collection: switching to Best Value Grader after today\'s run keeps today\'s plan with the notice', async () => {
    // Strictly one run a day across modes: the server answers Best with today's PSA plan + dailyLimit.
    const startCollectionGradingPlanJob = jest.fn(async (query?: { prefer?: string }) => {
      const prefer = query?.prefer;
      return {
        jobId: prefer === 'best' ? 'daily-limit-2026-12-01' : 'job-psa',
        status: 'done' as const,
        checked: mockCollectionGradingPlan.checkedCount,
        total: mockCollectionGradingPlan.checkedCount,
        plan: mockCollectionGradingPlan,
        ...(prefer === 'best'
          ? { dailyLimit: { message: COLLECTION_PLAN_LIMIT_COPY, resetsAt: '2026-12-02T00:00:00-08:00' } }
          : {}),
      };
    });
    renderWithProviders(
      <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} source="collection" />,
      { spotlightRepository: repository({ startCollectionGradingPlanJob }) },
    );
    expect(await screen.findByTestId('grading-plan-ready')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-limit-notice')).toBeNull();

    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    expect(await screen.findByTestId('grading-plan-limit-notice')).toHaveTextContent(COLLECTION_PLAN_LIMIT_COPY);
    expect(screen.getByTestId('grading-plan-limit-mode')).toHaveTextContent("Showing today's PSA only plan.");
    expect(screen.getByTestId('grading-plan-ready')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-error')).toBeNull();
    await waitFor(() => expect(startCollectionGradingPlanJob).toHaveBeenLastCalledWith({ prefer: 'best' }));
  });

  it('the grading limit messages say "Try again tomorrow."', () => {
    expect(COLLECTION_PLAN_LIMIT_COPY).toBe('You can plan your collection once a day. Try again tomorrow.');
    expect(GRADING_CHECKS_LIMIT_COPY).toMatch(/Try again tomorrow\.$/);
    // The chat's copy (assistantLimitCopy) is covered in assistant-screen-test.tsx.
  });
});
