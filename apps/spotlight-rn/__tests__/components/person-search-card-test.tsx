import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import type { UserProfile } from '@/features/auth/auth-models';
import { PersonSearchCard } from '@/features/profile/components/person-search-card';

import { renderWithProviders } from '../test-utils';

const PROFILE: UserProfile = {
  userID: 'user-1',
  displayName: 'Wabi-Sabi Collectibles',
  avatarURL: null,
  labelerEnabled: false,
  adminEnabled: false,
  bio: 'I buy and sell graded cards, hit me up!',
  followerCount: 2,
  followingCount: 3,
  reputation: 4,
};

describe('PersonSearchCard (Search COLLECTORS, Figma 6813:13905)', () => {
  it('draws the stats Regular 11 gray-600 and the bio Medium 14 gray-700', () => {
    renderWithProviders(
      <PersonSearchCard onPressHolding={jest.fn()} onPressProfile={jest.fn()} profile={PROFILE} testID="person" />,
    );

    for (const [id, label] of [
      ['followers', '2 FOLLOWERS'],
      ['following', '3 FOLLOWING'],
      ['fame', '4 FAME'],
    ] as const) {
      const stat = screen.getByTestId(`person-stat-${id}`);
      expect(stat).toHaveTextContent(label);
      expect(StyleSheet.flatten(stat.props.style)).toMatchObject({
        fontFamily: 'SpotlightBodyRegular',
        fontSize: 11,
        color: '#717171',
      });
    }

    expect(StyleSheet.flatten(screen.getByTestId('person-bio').props.style)).toMatchObject({
      fontFamily: 'SpotlightBodyMedium',
      fontSize: 14,
      color: '#4A4A4A',
    });
  });
});
