import {
  CARD_DETAIL_OPEN_GUARD_MS,
  claimCardDetailOpen,
  releaseCardDetailOpen,
} from '@/features/cards/card-detail-open-guard';

describe('card detail open guard', () => {
  it('lets the first tap through and swallows repeats while that page is opening', () => {
    expect(claimCardDetailOpen('sm7-1', 1_000)).toBe(true);
    expect(claimCardDetailOpen('sm7-1', 1_300)).toBe(false);
    expect(claimCardDetailOpen('sm7-1', 2_400)).toBe(false);
  });

  it('never blocks a different card', () => {
    expect(claimCardDetailOpen('sm7-1', 1_000)).toBe(true);
    expect(claimCardDetailOpen('sm7-2', 1_010)).toBe(true);
  });

  it('opens again once the page has appeared or closed', () => {
    expect(claimCardDetailOpen('sm7-1', 1_000)).toBe(true);
    releaseCardDetailOpen('sm7-1');
    expect(claimCardDetailOpen('sm7-1', 1_050)).toBe(true);
  });

  it('expires on its own when a push never produced a page', () => {
    expect(claimCardDetailOpen('sm7-1', 1_000)).toBe(true);
    expect(claimCardDetailOpen('sm7-1', 1_000 + CARD_DETAIL_OPEN_GUARD_MS)).toBe(true);
  });
});
