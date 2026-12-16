import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';

import { ProfileShareBubble } from '@/features/profile/components/profile-share-bubble';

describe('ProfileShareBubble', () => {
  beforeEach(() => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shares the public /u/<handle> link', () => {
    render(<ProfileShareBubble displayName="Ash Ketchum" handle="ash" />);
    const bubble = screen.getByTestId('profile-share');
    expect(bubble.props.accessibilityLabel).toBe('Share profile');

    fireEvent.press(bubble);

    expect(Share.share).toHaveBeenCalledTimes(1);
    const payload = (Share.share as jest.Mock).mock.calls[0][0];
    expect(payload.message).toContain("Check out Ash Ketchum's collection");
    expect(`${payload.url ?? ''} ${payload.message}`).toMatch(/https:\/\/[a-z-]*api\.ekalight\.com\/u\/ash/);
  });

  it('renders nothing until the user has a handle', () => {
    render(<ProfileShareBubble displayName="Ash Ketchum" handle={null} />);
    expect(screen.queryByTestId('profile-share')).toBeNull();
  });
});
