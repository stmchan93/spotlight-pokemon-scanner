import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import type { InventoryCardEntry } from '@spotlight/api-client';

import {
  cardDetailPreviewFromInventoryEntry,
  saveCardDetailPreviewFromInventoryEntry,
} from '@/features/cards/card-detail-preview-session';
import {
  defaultLaneFromPreview,
  prefetchCardDetail,
} from '@/features/cards/card-detail-prefetch';
import { claimCardDetailOpen } from '@/features/cards/card-detail-open-guard';
import { PortfolioScreen } from '@/features/portfolio/screens/portfolio-screen';
import type { HomeProfileTabParam } from '@/lib/home-profile-tab';
import { useAppServices } from '@/providers/app-providers';

/**
 * The owner's profile (`PortfolioScreen`) with its card taps wired to the card
 * page. Mounted by today's Home (`/`) and by the new layout's PROFILE tab.
 */
export function OwnProfileScreen({
  onRequestedProfileTabHandled,
  requestedProfileTab,
}: {
  onRequestedProfileTabHandled?: () => void;
  requestedProfileTab?: HomeProfileTabParam | null;
}) {
  const router = useRouter();
  const { spotlightRepository } = useAppServices();
  // Stable: an inline handler re-rendered every collection row on each screen render.
  const openInventoryEntry = useCallback((entry: InventoryCardEntry) => {
    // A repeat tap while the page is still opening would stack a second one.
    if (!claimCardDetailOpen(entry.cardId)) {
      return;
    }
    const preview = cardDetailPreviewFromInventoryEntry(entry);
    prefetchCardDetail(
      spotlightRepository,
      entry.cardId,
      defaultLaneFromPreview(preview),
      preview.largeImageUrl ?? preview.imageUrl,
    );
    router.push({
      pathname: '/cards/[cardId]',
      params: {
        cardId: entry.cardId,
        entryId: entry.id,
        previewId: saveCardDetailPreviewFromInventoryEntry(entry),
      },
    });
  }, [router, spotlightRepository]);

  return (
    <PortfolioScreen
      onRequestedProfileTabHandled={onRequestedProfileTabHandled}
      requestedProfileTab={requestedProfileTab}
      onOpenInventoryEntry={openInventoryEntry}
    />
  );
}
