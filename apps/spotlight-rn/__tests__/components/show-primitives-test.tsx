import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { Button, CenteredToolbar, SectionBand, SectionEyebrowHeader, textStyles } from '@spotlight/design-system';
import { EventListCard, EventTag, EventTimingLine } from '@/features/events/components/event-list-card';
import { FindMoreShowsRow } from '@/features/events/components/find-more-shows-row';

import { renderWithProviders } from '../test-utils';
import { makeEvent } from '../features/events/event-fixtures';

describe('show primitives', () => {
  it('SectionEyebrowHeader: tracked Medium-13 title and a VIEW ALL action', () => {
    const onPress = jest.fn();
    renderWithProviders(<SectionEyebrowHeader actionLabel="View all" onActionPress={onPress} testID="eyebrow" title="Upcoming" />);
    expect(StyleSheet.flatten(screen.getByText('UPCOMING').props.style)).toMatchObject({ fontSize: 13, letterSpacing: 0.39 });
    fireEvent.press(screen.getByTestId('eyebrow-action'));
    expect(onPress).toHaveBeenCalled();
    expect(screen.getByText('VIEW ALL')).toBeTruthy();
  });

  it('SectionBand is the 4pt gray-50 strip', () => {
    renderWithProviders(<SectionBand testID="band" />);
    expect(StyleSheet.flatten(screen.getByTestId('band').props.style)).toMatchObject({ height: 4, backgroundColor: '#F7F7F7' });
  });

  it('CenteredToolbar centres the title over the subtitle between its slots', () => {
    renderWithProviders(
      <CenteredToolbar leading={<Text>back</Text>} subtitle="6 results" testID="bar" title="All shows" trailing={<Text>filter</Text>} />,
    );
    expect(screen.getByTestId('bar-title').props.children).toBe('ALL SHOWS');
    expect(screen.getByTestId('bar-subtitle').props.children).toBe('6 RESULTS');
    expect(StyleSheet.flatten(screen.getByTestId('bar-title').props.style)).toMatchObject({ fontSize: 15 });
    expect(screen.getByText('back')).toBeTruthy();
    expect(screen.getByText('filter')).toBeTruthy();
  });

  it('Button overline label is Medium 12', () => {
    renderWithProviders(<Button label="View show" labelStyleVariant="overline" testID="btn" uppercase />);
    expect(StyleSheet.flatten(screen.getByText('VIEW SHOW').props.style)).toMatchObject({
      fontFamily: textStyles.overlineMedium.fontFamily,
      fontSize: 12,
    });
  });

  it('EventTag inverse is white on gray-900', () => {
    renderWithProviders(<EventTag label="TIX ON SALE" testID="tag" tone="inverse" />);
    expect(StyleSheet.flatten(screen.getByTestId('tag').props.style)).toMatchObject({
      backgroundColor: '#1A1A1A',
      paddingHorizontal: 8,
      paddingVertical: 4,
    });
    expect(StyleSheet.flatten(screen.getByText('TIX ON SALE').props.style)).toMatchObject({ color: '#FFFFFF' });
  });

  it('compact and poster cards carry the bookmark only when wired', () => {
    const onToggleSave = jest.fn();
    const event = makeEvent({ id: 'seattle-2026-12', city: 'Seattle, WA' });
    const { rerender } = renderWithProviders(
      <EventListCard event={event} onPress={jest.fn()} onToggleSave={onToggleSave} saved={false} variant="compact" />,
    );
    expect(screen.getByText('WASHINGTON')).toBeTruthy();
    fireEvent.press(screen.getByTestId('event-card-seattle-2026-12-save'));
    expect(onToggleSave).toHaveBeenCalledTimes(1);

    rerender(<EventListCard event={event} onPress={jest.fn()} onToggleSave={onToggleSave} saved variant="poster" />);
    expect(screen.getByText('SEATTLE')).toBeTruthy();
    expect(screen.getByTestId('event-card-seattle-2026-12-save').props.accessibilityState).toMatchObject({ selected: true });

    rerender(<EventListCard event={event} onPress={jest.fn()} variant="compact" />);
    expect(screen.queryByTestId('event-card-seattle-2026-12-save')).toBeNull();
  });
  it('EventTimingLine: gray-700 text and divider by default, gray-600 when muted (Figma 7073:25102 / 7085:28503)', () => {
    const event = makeEvent({ openTime: '10:00', closeTime: '17:00' });
    const { rerender } = renderWithProviders(<EventTimingLine event={event} />);
    const colorOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;
    expect(colorOf('10AM - 5PM')).toBe('#4A4A4A');

    rerender(<EventTimingLine event={event} tone="muted" />);
    expect(colorOf('10AM - 5PM')).toBe('#717171');
  });

  it('homeRail card: 8pt corners and the bookmark when wired (Figma 7104:36581)', () => {
    const onToggleSave = jest.fn();
    const event = makeEvent({ id: 'hawaii' });
    renderWithProviders(<EventListCard event={event} onPress={jest.fn()} onToggleSave={onToggleSave} saved={false} variant="homeRail" />);
    const card = screen.getByTestId('event-card-hawaii');
    const style = StyleSheet.flatten(typeof card.props.style === 'function' ? card.props.style({ pressed: false }) : card.props.style);
    expect(style).toMatchObject({ borderRadius: 8, backgroundColor: '#F7F7F7' });
    fireEvent.press(screen.getByTestId('event-card-hawaii-save'));
    expect(onToggleSave).toHaveBeenCalledTimes(1);
  });

  it('FIND MORE SHOWS sits under a 1pt gray-200 rule', () => {
    renderWithProviders(<FindMoreShowsRow onPress={jest.fn()} testID="find-more" />);
    let node = screen.getByTestId('find-more').parent;
    while (node && StyleSheet.flatten(node.props.style)?.borderTopWidth == null) {
      node = node.parent;
    }
    expect(StyleSheet.flatten(node?.props.style)).toMatchObject({ borderTopColor: '#E8E8E8', borderTopWidth: 1 });
  });
});
