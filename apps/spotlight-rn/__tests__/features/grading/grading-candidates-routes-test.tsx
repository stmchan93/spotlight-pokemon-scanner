import { useLocalSearchParams, useRouter } from 'expo-router';
import { render } from '@testing-library/react-native';

import GradingCandidatesRoute from '@/app/(sheet)/grading/candidates';
import GradingCheckRoute from '@/app/(sheet)/grading/check/[cardId]';
import { setCardsToCheckOverride } from '@/features/grading/cards-to-check-flag';
import { GradingCandidatesScreen } from '@/features/grading/screens/grading-candidates-screen';
import { GradingCheckScreen } from '@/features/grading/screens/grading-check-screen';

jest.mock('expo-router', () => ({ Redirect: jest.fn(() => null), useRouter: jest.fn(), useLocalSearchParams: jest.fn() }));
jest.mock('@/features/grading/screens/grading-candidates-screen', () => ({ GradingCandidatesScreen: jest.fn(() => null) }));
jest.mock('@/features/grading/screens/grading-check-screen', () => ({ GradingCheckScreen: jest.fn(() => null) }));

const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: jest.fn(() => true) };
const card = {
  cardId: 'base2-28', variant: 'Unlimited', name: 'Vaporeon', setName: 'Jungle', number: '28/64',
  imageUrl: null, rawPriceUsd: 21, quantity: 1, answer: null,
};
const params = { cardId: 'base2-28', variant: 'Unlimited', name: 'Vaporeon', setName: 'Jungle', number: '28/64' };
const propsOf = (component: unknown) => (component as jest.Mock).mock.calls.at(-1)[0];

beforeEach(() => {
  setCardsToCheckOverride(true);
  jest.clearAllMocks();
  router.canGoBack.mockReturnValue(true);
  (useRouter as jest.Mock).mockReturnValue(router);
});

afterEach(() => setCardsToCheckOverride(null));

it('switched off: a link to either page goes home and never draws it', () => {
  setCardsToCheckOverride(false);
  (useLocalSearchParams as jest.Mock).mockReturnValue(params);
  render(<GradingCandidatesRoute />);
  render(<GradingCheckRoute />);
  expect(GradingCandidatesScreen).not.toHaveBeenCalled();
  expect(GradingCheckScreen).not.toHaveBeenCalled();
});

it('list: opens a check, the scanner, and closes even from a deep link', () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  render(<GradingCandidatesRoute />);
  const props = propsOf(GradingCandidatesScreen);
  expect(props.source).toBe('collection');
  props.onOpenCard(card, 'try_first');
  expect(router.push).toHaveBeenCalledWith({ pathname: '/grading/check/[cardId]', params: { ...params, source: 'try_first' } });
  props.onScan();
  expect(router.dismissTo).toHaveBeenCalledWith('/scan');
  props.onClose();
  expect(router.back).toHaveBeenCalledTimes(1);
  router.canGoBack.mockReturnValue(false);
  props.onClose();
  expect(router.replace).toHaveBeenCalledWith('/');
});

it('check: reads its params, and the next card replaces this one', () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ ...params, source: 'list' });
  render(<GradingCheckRoute />);
  const props = propsOf(GradingCheckScreen);
  expect(props).toMatchObject({ cardId: 'base2-28', variant: 'Unlimited', name: 'Vaporeon', cardNumber: '28/64', source: 'list' });
  props.onOpenNext(card, 'next');
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/grading/check/[cardId]', params: { ...params, source: 'next' } });
  expect(router.push).not.toHaveBeenCalled();
});

it('check: a bare link still works', () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ cardId: 'base2-28', source: 'nonsense' });
  router.canGoBack.mockReturnValue(false);
  render(<GradingCheckRoute />);
  const props = propsOf(GradingCheckScreen);
  expect(props).toMatchObject({ name: 'This card', variant: null, source: 'link' });
  props.onClose();
  expect(router.replace).toHaveBeenCalledWith('/grading/candidates');
});
