import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import {
  mockCardGradingAnalysis,
  mockCardGradingAnalysisOnlyAt10,
  type CardGradingAnalysis,
  type SpotlightRepository,
} from '@spotlight/api-client';
import { CardConfigurator } from '@/features/cards/components/card-configurator';
import {
  GRADING_REVEAL_MS,
  GradingAnalysisSheet,
  clearGradingAnalysisCache,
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
    expect(JSON.parse(href.params.page)).toEqual({
      kind: 'card',
      label: 'Charizard ex · Paldea Evolved',
      params: { card_id: 'sv2-232', grader: 'PSA', variant: 'Holofoil' },
    });
  });
});

describe('CardConfigurator aiAction', () => {
  const base = {
    graders: ['Raw', 'PSA'],
    onSelectGrader: jest.fn(),
    onSelectLanguage: jest.fn(),
    onSelectVariant: jest.fn(),
    selectedGrader: 'Raw',
    selectedLanguage: 'EN',
    selectedVariant: null,
    testID: 'configurator',
    variants: [],
  };

  it('sits on the language row beside the chips', () => {
    const onPress = jest.fn();
    renderWithProviders(
      <CardConfigurator {...base} aiAction={<WorthGradingButton onPress={onPress} />} languages={['EN', 'JP']} />,
    );

    expect(screen.queryByTestId('configurator-ai-row')).toBeNull();
    const button = screen.getByTestId('worth-grading-button');
    expect(within(button).getByText('Worth grading?')).toBeTruthy();
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalled();
  });

  it('gets its own right-aligned row when there is no language row', () => {
    renderWithProviders(
      <CardConfigurator {...base} aiAction={<WorthGradingButton onPress={jest.fn()} />} languages={[]} />,
    );

    expect(within(screen.getByTestId('configurator-ai-row')).getByTestId('worth-grading-button')).toBeTruthy();
  });

  it('renders nothing extra without an aiAction', () => {
    renderWithProviders(<CardConfigurator {...base} languages={[]} />);

    expect(screen.queryByTestId('configurator-ai-row')).toBeNull();
    expect(screen.queryByTestId('worth-grading-button')).toBeNull();
  });
});
