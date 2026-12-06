import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { SearchField, SpotlightThemeProvider } from '@spotlight/design-system';

const HINTS = ['Try “Luffy eating”', 'Try “Pokémon eating food”'] as const;

async function renderField(value = '') {
  render(
    <SpotlightThemeProvider>
      <SearchField
        accessibilityLabel="Search or ask anything"
        placeholder="Search or ask anything…"
        placeholderHints={HINTS}
        testID="field"
        value={value}
        variant="ai"
      />
    </SpotlightThemeProvider>,
  );
  await act(async () => {});
  return screen.getByTestId('field');
}

describe('SearchField placeholderHints', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('cycles hints, then back to the placeholder, while empty and unfocused', async () => {
    const field = await renderField();
    expect(field.props.placeholder).toBe('Search or ask anything…');
    act(() => jest.advanceTimersByTime(3500));
    expect(screen.getByTestId('field').props.placeholder).toBe(HINTS[0]);
    act(() => jest.advanceTimersByTime(3500));
    expect(screen.getByTestId('field').props.placeholder).toBe(HINTS[1]);
    act(() => jest.advanceTimersByTime(3500));
    expect(screen.getByTestId('field').props.placeholder).toBe('Search or ask anything…');
    expect(screen.getByTestId('field').props.accessibilityLabel).toBe('Search or ask anything');
  });

  it('shows the static placeholder while focused', async () => {
    const field = await renderField();
    act(() => jest.advanceTimersByTime(3500));
    fireEvent(field, 'focus');
    expect(screen.getByTestId('field').props.placeholder).toBe('Search or ask anything…');
    act(() => jest.advanceTimersByTime(3500 * 3));
    expect(screen.getByTestId('field').props.placeholder).toBe('Search or ask anything…');
  });

  it('does not rotate with text in the field', async () => {
    await renderField('eevee');
    act(() => jest.advanceTimersByTime(3500 * 3));
    expect(screen.getByTestId('field').props.placeholder).toBe('Search or ask anything…');
  });

  it('does not rotate under Reduce Motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await renderField();
    act(() => jest.advanceTimersByTime(3500 * 3));
    expect(screen.getByTestId('field').props.placeholder).toBe('Search or ask anything…');
  });
});
