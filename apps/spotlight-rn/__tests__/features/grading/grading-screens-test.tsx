import AsyncStorage from '@react-native-async-storage/async-storage';
import { keepMoneyTogether } from '@/features/grading/grading-format';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';

import {
  MockSpotlightRepository,
  mockCollectionGradingPlan,
  mockCollectionGradingPlanBestValue,
  mockGradingSubmissionDraft,
  mockGradingSubmissionSent,
  type SpotlightRepository,
} from '@spotlight/api-client';
import {
  GRADING_REVEAL_MS,
  GradingAnalysisSheet,
  clearGradingAnalysisCache,
} from '@/features/cards/components/grading-analysis-sheet';
import { GradingCollectionActions } from '@/features/grading/components/grading-collection-actions';
import { gradingPreferStorageKey, resetGradingPreferForTests } from '@/features/grading/grading-prefer-store';
import { resetGradingSubmissionStore, useGradingSubmissions } from '@/features/grading/grading-submission-store';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';
import { GradingSubmissionScreen } from '@/features/grading/screens/grading-submission-screen';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const push = jest.fn();

// On-device storage, so the plan's switch persists across mounts like a device would.
let mockStorage: Record<string, string> = {};
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) => mockStorage[key] ?? null);
jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
  mockStorage[key] = value;
});

/** The stock mock with the grading agent on, behind the test wrapper. */
function gradingRepository(
  overrides: Partial<SpotlightRepository> = {},
  seed: Parameters<MockSpotlightRepository['seedGradingSubmissions']>[0] = [],
) {
  const base = new MockSpotlightRepository();
  base.gradingAgentEnabled = true;
  base.seedGradingSubmissions(seed);
  const spies = {
    getCardGradingPlan: jest.fn((query: Parameters<SpotlightRepository['getCardGradingPlan']>[0]) => base.getCardGradingPlan(query)),
    getCollectionGradingPlan: jest.fn((query?: Parameters<SpotlightRepository['getCollectionGradingPlan']>[0]) => base.getCollectionGradingPlan(query)),
    listGradingSubmissions: jest.fn(() => base.listGradingSubmissions()),
    createGradingSubmission: jest.fn((input: Parameters<SpotlightRepository['createGradingSubmission']>[0]) => base.createGradingSubmission(input)),
    updateGradingSubmission: jest.fn((id: string, patch: Parameters<SpotlightRepository['updateGradingSubmission']>[1]) => base.updateGradingSubmission(id, patch)),
    deleteGradingSubmission: jest.fn((id: string) => base.deleteGradingSubmission(id)),
  };
  return { repository: createTestSpotlightRepository({ ...spies, ...overrides }), spies };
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
  mockStorage = {};
  resetGradingPreferForTests();
  resetGradingSubmissionStore();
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

  it('adds the card to a new draft at the verdict grader and offers the submission', async () => {
    const { repository, spies } = gradingRepository();
    renderCard(repository);
    fireEvent.press(await screen.findByTestId('grading-plan-card-add'));

    await waitFor(() => expect(spies.createGradingSubmission).toHaveBeenCalledWith({
      grader: 'PSA', tier: 'standard', items: [{ cardId: 'sv2-232', variant: 'Holofoil' }],
    }));
    expect(await screen.findByText('In submission')).toBeTruthy();
    expect(screen.getByText('Added · View submission')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_submission_updated', { action: 'create', count: 1 });
    fireEvent.press(screen.getByLabelText('View submission'));
    expect(push).toHaveBeenCalledWith('/grading/submission');
  });

  it('opens chat with the card loaded and a starter question', async () => {
    renderCard(gradingRepository().repository);
    fireEvent.press(await screen.findByTestId('grading-plan-card-ask'));
    const href = push.mock.calls[0][0] as { pathname: string; params: Record<string, string> };
    expect(href.pathname).toBe('/assistant');
    expect(JSON.parse(href.params.page)).toMatchObject({ kind: 'card', params: { card_id: 'sv2-232', grader: 'PSA' } });
    expect(href.params.prompt).toContain('Why grade my Mega Dragonite (Paldea Evolved 232/193) at PSA?');
  });

  it('hides Add to submission when the server has no submissions route', async () => {
    const { repository } = gradingRepository({ listGradingSubmissions: async () => null });
    renderCard(repository);
    expect(await screen.findByTestId('grading-plan-card-ask')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('grading-plan-card-add')).not.toBeOnTheScreen());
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
    const onReviewSubmission = jest.fn();
    renderWithProviders(
      <GradingPlanScreen
        onClose={jest.fn()}
        onOpenCard={onOpenCard}
        onReviewSubmission={onReviewSubmission}
        rawCardCount={87}
        source="collection"
      />,
      { spotlightRepository: repository },
    );
    return { onOpenCard, onReviewSubmission };
  }

  it('shows the progress line, then the headline and groups with NOT WORTH IT collapsed', async () => {
    let resolve: (value: typeof mockCollectionGradingPlan) => void = () => {};
    const getCollectionGradingPlan = jest.fn(() => new Promise<typeof mockCollectionGradingPlan>((done) => { resolve = done; }));
    const { repository } = gradingRepository({ getCollectionGradingPlan });
    const { onOpenCard } = renderPlan(repository);
    expect(screen.getByText('Checking 87 cards · 5 graders…')).toBeTruthy();
    // The fetch waits for the stored switch.
    await waitFor(() => expect(getCollectionGradingPlan).toHaveBeenCalledWith({ prefer: 'psa' }));

    await act(async () => resolve(mockCollectionGradingPlan));
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether('5 cards worth grading at PSA · about +$458'));
    expect(screen.getByText('GRADE')).toBeTruthy();
    expect(screen.getByText('SELL RAW INSTEAD')).toBeTruthy();
    expect(screen.getByText('HOLD')).toBeTruthy();
    expect(screen.getByText('NOT WORTH IT')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-row-sv2-232')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-row-mcdonalds25-16')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-plan-group-skip-header'));
    expect(screen.getByTestId('grading-plan-row-mcdonalds25-16')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_plan_generated', { checked_count: 87, grade_count: 5, prefer: 'psa' });

    fireEvent.press(screen.getByTestId('grading-plan-row-sm7-1'));
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'sm7-1', action: 'sell_raw' }));
  });

  it('shows "Start with" and builds that package on Review submission', async () => {
    const { repository, spies } = gradingRepository();
    const { onReviewSubmission } = renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-start-with-line')).toHaveTextContent('3 cards at PSA Standard → +$342');
    // The package is smaller than the GRADE group.
    expect(mockCollectionGradingPlan.groups.grade).toHaveLength(5);
    fireEvent.press(screen.getByTestId('grading-plan-review'));
    await waitFor(() => expect(onReviewSubmission).toHaveBeenCalled());
    expect(spies.createGradingSubmission).toHaveBeenCalledWith({
      grader: 'PSA',
      tier: 'standard',
      items: [
        { cardId: 'swsh7-215', variant: 'Holofoil' },
        { cardId: 'swshp-SWSH176', variant: null },
        { cardId: 'xyp-111', variant: 'Holofoil' },
      ],
    });
  });

  it('hides "Start with" when there is no suggested package', async () => {
    const { repository } = gradingRepository({
      getCollectionGradingPlan: async () => ({ ...mockCollectionGradingPlan, suggestedSubmission: null }),
    });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-headline')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-start-with')).toBeNull();
    expect(screen.queryByTestId('grading-plan-review')).toBeNull();
  });

  it('shows summary chips that scroll to their group (Skip expands)', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => {});
    try {
      renderPlan(gradingRepository().repository);
      expect(await screen.findByTestId('grading-plan-chips')).toBeTruthy();
      expect(screen.getByTestId('grading-plan-chip-grade')).toHaveTextContent('Grade 5');
      expect(screen.getByTestId('grading-plan-chip-sell_raw')).toHaveTextContent('Sell raw 1');
      expect(screen.getByTestId('grading-plan-chip-hold')).toHaveTextContent('Hold 1');
      expect(screen.getByTestId('grading-plan-chip-skip')).toHaveTextContent('Skip 2');

      fireEvent(screen.getByTestId('grading-plan-group-hold'), 'layout', { nativeEvent: { layout: { x: 0, y: 640, width: 300, height: 80 } } });
      fireEvent(screen.getByTestId('grading-plan-group-skip'), 'layout', { nativeEvent: { layout: { x: 0, y: 900, width: 300, height: 40 } } });
      fireEvent.press(screen.getByTestId('grading-plan-chip-hold'));
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 640 - 16, animated: true });

      expect(screen.queryByTestId('grading-plan-row-mcdonalds25-16')).toBeNull();
      fireEvent.press(screen.getByTestId('grading-plan-chip-skip'));
      expect(screen.getByTestId('grading-plan-row-mcdonalds25-16')).toBeTruthy();
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 900 - 16, animated: true });
    } finally {
      scrollTo.mockRestore();
    }
  });

  it('shows a row\'s alternative line in PSA mode', async () => {
    renderPlan(gradingRepository().repository);
    expect(await screen.findByTestId('grading-plan-row-swsh7-215-alternative')).toHaveTextContent('CGC: +$180 more, back ~6 weeks sooner');
    expect(screen.queryByTestId('grading-plan-row-sv2-232-alternative')).toBeNull();
  });

  it('switches to Best value: refetches with prefer, remembers it, and logs it', async () => {
    const { repository, spies } = gradingRepository();
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-headline')).toHaveTextContent(/^5 cards worth grading at PSA/);
    expect(spies.getCollectionGradingPlan).toHaveBeenCalledTimes(1);
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'psa' });

    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether(mockCollectionGradingPlanBestValue.headline)));
    expect(spies.getCollectionGradingPlan).toHaveBeenLastCalledWith({ prefer: 'best' });
    expect(screen.getByTestId('grading-plan-start-with-line')).toHaveTextContent('1 card at CGC Standard → +$470');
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
    expect(await screen.findByTestId('grading-plan-chip-skip')).toHaveTextContent('Skip 2');
    // Older-server headline: the package's profit.
    expect(screen.getByTestId('grading-plan-headline')).toHaveTextContent(keepMoneyTogether('Grade 5 cards → about +$342 after fees'));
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
    expect(screen.queryByTestId('grading-plan-review')).toBeNull();
  });

  it('shows not-available on an older server', async () => {
    const { repository } = gradingRepository({ getCollectionGradingPlan: async () => null });
    renderPlan(repository);
    expect(await screen.findByTestId('grading-plan-unavailable')).toBeTruthy();
  });
});

describe('GradingSubmissionScreen', () => {
  function renderSubmission(seed = [mockGradingSubmissionDraft, mockGradingSubmissionSent]) {
    const result = gradingRepository({}, seed);
    renderWithProviders(<GradingSubmissionScreen onClose={jest.fn()} />, { spotlightRepository: result.repository });
    return result;
  }

  it('shows totals, warnings and the sent badge', async () => {
    renderSubmission();
    expect(await screen.findByTestId('grading-submission-draft')).toBeTruthy();
    expect(screen.getByTestId('grading-submission-total-fees')).toHaveTextContent('Fees · 3 cards$170');
    expect(screen.getByTestId('grading-submission-total-profit')).toHaveTextContent('Expected profit if all get a 9+$152');
    expect(screen.getByTestId('grading-submission-warning-mixed_graders')).toBeTruthy();
    expect(screen.getByTestId('grading-submission-warning-missing_graded_sales')).toBeTruthy();
    expect(screen.getByTestId('grading-submission-item-mcdonalds25-21|-badge')).toHaveTextContent('At PSA · sent Nov 4');
  });

  it('changes a grader, removes a card, copies and marks sent', async () => {
    const { spies } = renderSubmission();
    fireEvent.press(await screen.findByTestId('grading-submission-item-xyp-111|Holofoil-picker'));
    fireEvent.press(screen.getByTestId('grading-submission-item-xyp-111|Holofoil-grader-CGC'));
    await waitFor(() => expect(spies.updateGradingSubmission).toHaveBeenCalledWith('sub-draft-1', {
      items: [
        { cardId: 'sv2-232', variant: 'Holofoil', grader: 'CGC', tier: 'standard' },
        { cardId: 'swshp-SWSH176', variant: null, grader: 'CGC', tier: 'standard' },
        { cardId: 'xyp-111', variant: 'Holofoil', grader: 'CGC', tier: 'economy' },
      ],
    }));
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_submission_updated', { action: 'change_grader' });
    // One grader now: the mock drops the mixed-graders warning.
    await waitFor(() => expect(screen.queryByTestId('grading-submission-warning-mixed_graders')).not.toBeOnTheScreen());

    // Controls stay disabled until the change settles.
    await waitFor(() => expect(screen.getByTestId('grading-submission-mark-sent')).toBeEnabled());
    fireEvent.press(screen.getByTestId('grading-submission-item-swshp-SWSH176|-remove'));
    await waitFor(() => expect(screen.queryByTestId('grading-submission-item-swshp-SWSH176|')).not.toBeOnTheScreen());

    await waitFor(() => expect(screen.getByTestId('grading-submission-mark-sent')).toBeEnabled());
    fireEvent.press(screen.getByTestId('grading-submission-copy'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      'Mega Dragonite · Paldea Evolved · #232/193 · CGC Standard\nCelebi · XY Black Star Promos · #XY111 · CGC Economy',
    ));

    fireEvent.press(screen.getByTestId('grading-submission-mark-sent'));
    await waitFor(() => expect(screen.queryByTestId('grading-submission-draft')).not.toBeOnTheScreen());
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_submission_sent', { count: 2, grader: 'CGC' });
  });

  it('shows the empty state', async () => {
    renderSubmission([]);
    expect(await screen.findByTestId('grading-submission-empty')).toBeTruthy();
  });
});

describe('Collection grading actions', () => {
  function Harness({ rawCardCount }: { rawCardCount: number }) {
    const submissions = useGradingSubmissions({ autoLoad: true });
    return (
      <GradingCollectionActions
        onOpenPlan={jest.fn()}
        onOpenSubmission={jest.fn()}
        rawCardCount={rawCardCount}
        submissions={submissions}
      />
    );
  }

  it('shows the Plan button and the Submission pill while a submission exists', async () => {
    const { repository } = gradingRepository({}, [mockGradingSubmissionDraft]);
    renderWithProviders(<Harness rawCardCount={5} />, { spotlightRepository: repository });
    expect(await screen.findByTestId('collection-plan-grading')).toBeTruthy();
    expect(screen.getByText('Submission · 3')).toBeTruthy();
  });

  it('hides the pill with no submission and the Plan button with no raw cards', async () => {
    const { repository, spies } = gradingRepository();
    renderWithProviders(<Harness rawCardCount={0} />, { spotlightRepository: repository });
    await waitFor(() => expect(spies.listGradingSubmissions).toHaveBeenCalled());
    expect(screen.queryByTestId('collection-grading-actions')).toBeNull();
  });

  it('hides everything on an older server (404)', async () => {
    const listGradingSubmissions = jest.fn(async () => null);
    const { repository } = gradingRepository({ listGradingSubmissions });
    renderWithProviders(<Harness rawCardCount={5} />, { spotlightRepository: repository });
    await waitFor(() => expect(listGradingSubmissions).toHaveBeenCalled());
    expect(screen.queryByTestId('collection-plan-grading')).toBeNull();
  });
});
