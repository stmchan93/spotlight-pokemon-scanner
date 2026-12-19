import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import {
  mockCardGradingAnalysis,
  mockCardGradingAnalysisOnlyAt10,
  type CardGradingAnalysis,
  type SpotlightRepository,
} from '@spotlight/api-client';
import {
  GRADING_REVEAL_MS,
  GradingAnalysisSheet,
  clearGradingAnalysisCache,
  hasPsaGradingPrices,
} from '@/features/cards/components/grading-analysis-sheet';
import { WorthGradingButton } from '@/features/cards/components/worth-grading-button';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}));

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
}));

const push = jest.fn();

function renderSheet(
  getCardGradingAnalysis: SpotlightRepository['getCardGradingAnalysis'],
  props: Partial<Parameters<typeof GradingAnalysisSheet>[0]> = {},
) {
  const onClose = jest.fn();
  const element = (visible: boolean) => (
    <GradingAnalysisSheet
      cardId="sv2-232"
      cardName="Charizard ex"
      cardNumber="232/193"
      game="pokemon"
      onClose={onClose}
      setName="Paldea Evolved"
      variant="Holofoil"
      visible={visible}
      // The calculating beat + count-up have their own test below.
      animated={false}
      {...props}
    />
  );
  const view = renderWithProviders(element(true), {
    spotlightRepository: createTestSpotlightRepository({ getCardGradingAnalysis }),
  });
  return { ...view, onClose, rerenderVisible: (visible: boolean) => view.rerender(element(visible)) };
}

function withVerdict(
  verdict: CardGradingAnalysis['verdict'],
  outcomes: CardGradingAnalysis['outcomes'] = mockCardGradingAnalysis.outcomes,
): CardGradingAnalysis {
  return { ...mockCardGradingAnalysis, verdict, outcomes };
}

describe('GradingAnalysisSheet', () => {
  beforeEach(() => {
    (useRouter as jest.Mock).mockReturnValue({ push, replace: jest.fn(), back: jest.fn() });
  });

  afterEach(() => {
    clearGradingAnalysisCache();
    jest.clearAllMocks();
  });

  it('shows the calculating steps while the analysis is on its way', async () => {
    let resolve: (value: CardGradingAnalysis | null) => void = () => {};
    renderSheet(() => new Promise((done) => { resolve = done; }));

    expect(screen.getByText('✦ Worth grading?')).toBeTruthy();
    expect(screen.getByTestId('grading-analysis-sheet-calculating')).toBeTruthy();
    expect(screen.getByText('Pulling PSA 10 sales…')).toBeTruthy();

    // The analysis is asked for once the plan read (null here: older server) settles.
    await act(async () => {});
    await act(async () => resolve(mockCardGradingAnalysis));
    expect(screen.queryByTestId('grading-analysis-sheet-calculating')).toBeNull();
  });

  it('animated: holds the reveal for the calculating beat, then counts the number up', async () => {
    jest.useFakeTimers();
    try {
      renderSheet(async () => mockCardGradingAnalysis, { animated: true });
      await act(async () => {});
      // The data is already here, but the steps still run.
      expect(screen.getByTestId('grading-analysis-sheet-calculating')).toBeTruthy();
      act(() => jest.advanceTimersByTime(600));
      expect(screen.getByText('Checking the raw price…')).toBeTruthy();

      act(() => jest.advanceTimersByTime(GRADING_REVEAL_MS));
      expect(screen.queryByTestId('grading-analysis-sheet-calculating')).toBeNull();
      expect(screen.getByTestId('grading-analysis-sheet-hero')).not.toHaveTextContent('+$233');
      act(() => jest.advanceTimersByTime(1000));
      expect(screen.getByTestId('grading-analysis-sheet-hero')).toHaveTextContent('+$233');
    } finally {
      jest.useRealTimers();
    }
  });

  it('leads with one big number: the best grade over selling raw, then the catch', async () => {
    renderSheet(async () => mockCardGradingAnalysis);

    expect(await screen.findByTestId('grading-analysis-sheet-hero')).toHaveTextContent('+$233');
    expect(screen.getByTestId('grading-analysis-sheet-hero-caption')).toHaveTextContent('if it grades PSA 10');
    expect(screen.getByTestId('grading-analysis-sheet-catch')).toHaveTextContent('A 9 still makes $18 · ~$35 to grade');
    // The breakdown waits behind "How we got this".
    expect(screen.queryByTestId('grading-analysis-sheet-details')).toBeNull();
    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_analysis_result', { verdict: 'worth_it', summarySource: 'ai' });
  });

  it('says what a 9 costs you when only a 10 pays', async () => {
    renderSheet(async () => mockCardGradingAnalysisOnlyAt10);

    expect(await screen.findByTestId('grading-analysis-sheet-hero')).toHaveTextContent('+$38');
    expect(screen.getByTestId('grading-analysis-sheet-catch')).toHaveTextContent('A 9 loses $15 · ~$35 to grade');
  });

  it('shows the loss when even the top grade does not pay', async () => {
    renderSheet(async () => withVerdict('not_worth_it', [
      { grade: '10', priceUsd: 40, netUsd: 5.01, gainVsRawUsd: -6.99, worthIt: false },
      { grade: '9', priceUsd: 30, netUsd: -4.99, gainVsRawUsd: -16.99, worthIt: false },
    ]));

    expect(await screen.findByTestId('grading-analysis-sheet-hero')).toHaveTextContent('−$6.99');
    expect(screen.getByTestId('grading-analysis-sheet-hero-caption')).toHaveTextContent('even at a PSA 10');
  });

  it('"How we got this" is a 4-line receipt', async () => {
    renderSheet(async () => mockCardGradingAnalysis);
    fireEvent.press(await screen.findByTestId('grading-analysis-sheet-details-toggle'));

    expect(screen.getByTestId('grading-analysis-sheet-receipt-graded')).toHaveTextContent('PSA 10 sells for$310');
    expect(screen.getByTestId('grading-analysis-sheet-receipt-raw')).toHaveTextContent('Instead of selling raw−$42');
    expect(screen.getByTestId('grading-analysis-sheet-receipt-cost')).toHaveTextContent('Grading + shipping−$35');
    expect(screen.getByTestId('grading-analysis-sheet-receipt-total')).toHaveTextContent('You make+$233');
    expect(screen.getByTestId('grading-analysis-sheet-fees-caption'))
      .toHaveTextContent('Estimates from recent sales · PSA fees as of Nov 1, 2026');
  });

  it('says so when there are not enough PSA sales (204)', async () => {
    renderSheet(async () => null);

    expect(await screen.findByTestId('grading-analysis-sheet-empty'))
      .toHaveTextContent('Not enough PSA sales to judge this card yet.');
  });

  it('says a cheap card with no PSA sales is probably not worth grading', async () => {
    renderSheet(async () => null, { rawPriceUsd: 1 });

    expect(await screen.findByTestId('grading-analysis-sheet-empty')).toHaveTextContent(/^Probably not worth grading\./);
  });

  it('hides Ask Ekalight when the card has no PSA sales to talk about', async () => {
    renderSheet(async () => null);
    await screen.findByTestId('grading-analysis-sheet-empty');
    expect(screen.queryByTestId('grading-analysis-sheet-ask')).not.toBeOnTheScreen();
  });

  it('hides Ask Ekalight when no PSA 9 or 10 has a price', async () => {
    renderSheet(async () => withVerdict('not_worth_it', [{ grade: '8', priceUsd: 40, netUsd: 10, gainVsRawUsd: -5, worthIt: false }]));
    await screen.findByTestId('grading-analysis-sheet-result');
    expect(screen.queryByTestId('grading-analysis-sheet-ask')).not.toBeOnTheScreen();
  });

  it('hasPsaGradingPrices needs a priced PSA 9 or 10', () => {
    expect(hasPsaGradingPrices(null)).toBe(false);
    expect(hasPsaGradingPrices(mockCardGradingAnalysis)).toBe(true);
    expect(hasPsaGradingPrices(withVerdict('worth_it', [{ grade: '10', priceUsd: 0, netUsd: 0, gainVsRawUsd: 0, worthIt: false }]))).toBe(false);
    expect(hasPsaGradingPrices(withVerdict('worth_it', [{ grade: '9', priceUsd: 120, netUsd: 80, gainVsRawUsd: 20, worthIt: true }]))).toBe(true);
  });

  it('offers a retry after a failure', async () => {
    const fetcher = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mockCardGradingAnalysisOnlyAt10);
    renderSheet(fetcher);

    fireEvent.press(await screen.findByTestId('grading-analysis-sheet-retry'));

    expect(await screen.findByTestId('grading-analysis-sheet-hero')).toHaveTextContent('+$38');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fetches once per card + printing and re-opens from the session cache', async () => {
    const fetcher = jest.fn(async () => mockCardGradingAnalysis);
    const { rerenderVisible } = renderSheet(fetcher);
    await screen.findByTestId('grading-analysis-sheet-hero');

    rerenderVisible(false);
    rerenderVisible(true);

    expect(screen.getByTestId('grading-analysis-sheet-hero')).toHaveTextContent('+$233');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith({ cardId: 'sv2-232', variant: 'Holofoil', grader: 'PSA' });
  });

  it('Ask Ekalight closes the sheet and opens the chat with the question', async () => {
    const { onClose } = renderSheet(async () => mockCardGradingAnalysis);
    await screen.findByTestId('grading-analysis-sheet-hero');

    fireEvent.press(screen.getByTestId('grading-analysis-sheet-ask'));

    expect(capturePostHogEvent).toHaveBeenCalledWith('grading_analysis_ask_ekalight', { game: 'pokemon' });
    expect(onClose).toHaveBeenCalled();
    expect(push).toHaveBeenCalledTimes(1);
    const href = push.mock.calls[0][0] as { pathname: string; params: Record<string, string> };
    expect(href.pathname).toBe('/assistant');
    expect(href.params.prompt).toBe(
      'Is my Charizard ex (Paldea Evolved 232/193) worth grading with PSA? Help me pick a tier.',
    );
    // The app wrote this question, so the chat sends it with origin app_prompt.
    expect(href.params.promptOrigin).toBe('app_prompt');
    expect(JSON.parse(href.params.page)).toEqual({
      kind: 'card',
      label: 'Charizard ex · Paldea Evolved',
      params: { card_id: 'sv2-232', grader: 'PSA', variant: 'Holofoil' },
    });
  });
});

describe('WorthGradingButton', () => {
  it('reads "Grade" and fires onPress', () => {
    const onPress = jest.fn();
    renderWithProviders(<WorthGradingButton onPress={onPress} />);

    const button = screen.getByTestId('worth-grading-button');
    expect(within(button).getByText('Grade')).toBeTruthy();
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalled();
  });
});
