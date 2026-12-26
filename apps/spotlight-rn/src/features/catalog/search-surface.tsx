import { useRouter } from 'expo-router';

import { assistantHref } from '@/features/assistant/assistant-route';
import { prefetchCardDetail } from '@/features/cards/card-detail-prefetch';
import { claimCardDetailOpen } from '@/features/cards/card-detail-open-guard';
import {
  saveCardDetailPreviewFromCatalogResult,
  saveCardDetailPreviewFromForeignInventoryEntry,
} from '@/features/cards/card-detail-preview-session';
import { SearchScreen, type SearchScreenProps } from '@/features/catalog/screens/search-screen';
import { useAppServices } from '@/providers/app-providers';

/**
 * Search with its navigation wired: the /catalog/search sheet renders
 * `<SearchSurface mode="sheet" />`, the dev screens `<SearchSurface mode="tab" />`
 * (the old bottom-bar Search tab's look). One place owns where a result, a person or
 * one of their cards goes, so the two cannot drift.
 */
export function SearchSurface({
  mode,
  ...initial
}: Pick<SearchScreenProps, 'mode' | 'initialQuery' | 'initialTab' | 'initialFocusText'>) {
  const router = useRouter();
  const { spotlightRepository } = useAppServices();

  return (
    <SearchScreen
      {...initial}
      mode={mode}
      onAskAssistant={(question, game) => {
        router.push(assistantHref('home', [], game, null, question));
      }}
      onClose={() => router.back()}
      onOpenCard={(result) => {
        // A repeat tap while the page is still opening would stack a second one.
        if (!claimCardDetailOpen(result.cardId)) {
          return;
        }
        prefetchCardDetail(spotlightRepository, result.cardId, undefined, result.imageUrl);
        router.push({
          pathname: '/cards/[cardId]',
          params: {
            cardId: result.cardId,
            previewId: saveCardDetailPreviewFromCatalogResult(result),
          },
        });
      }}
      onOpenCardId={(cardId, imageUrl) => {
        if (!claimCardDetailOpen(cardId)) {
          return;
        }
        prefetchCardDetail(spotlightRepository, cardId, undefined, imageUrl);
        router.push({ pathname: '/cards/[cardId]', params: { cardId } });
      }}
      onOpenEvent={(event) => {
        router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never);
      }}
      onViewAllShows={() => router.push('/events' as never)}
      onOpenHolding={(_profile, entry) => {
        // Someone else's copy: a display-only preview, never their entry id —
        // that would open the card page as an UPDATE of their row.
        router.push({
          pathname: '/cards/[cardId]',
          params: {
            cardId: entry.cardId,
            previewId: saveCardDetailPreviewFromForeignInventoryEntry(entry),
          },
        });
      }}
      onOpenProfile={(profile) => {
        const handle = profile.handle?.trim();
        router.push({
          pathname: '/u/[handle]',
          params: {
            handle: handle && handle.length > 0 ? handle : profile.userID,
            userId: profile.userID,
          },
        });
      }}
      onSelectExpansion={(expansion, selectedGame) => {
        router.push({
          pathname: '/catalog/expansion/[expansionId]',
          params: { expansionId: expansion.id, game: selectedGame, name: expansion.name },
        });
      }}
    />
  );
}
