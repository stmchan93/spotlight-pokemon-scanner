import { useCallback, useEffect, useMemo, useRef } from 'react';

import {
  isChangeSort,
  type CardGame,
  type MarketAnalytics,
  type MarketSetSearchHit,
  type MarketWindow,
} from '@spotlight/api-client';

import { useCatalogCardSearch, type CatalogCardSearch } from '@/features/catalog/hooks/use-catalog-card-search';
import {
  useSmartCatalogSearch,
  type SmartCatalogSearch,
  type SmartSearchDirectRanking,
  type SmartSearchSettled,
} from '@/features/catalog/hooks/use-smart-catalog-search';
import type { MoverDirection } from '@/features/market/components/market-analytics-sections';
import { parseMarketQuery } from '@/features/market/market-query';
import { useMarketAnalytics } from '@/features/market/use-market-analytics';
import { useMarketSetSearch } from '@/features/market/use-market-set-search';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const MIN_QUERY_LENGTH = 2;

export type MarketSearch = {
  active: boolean;
  /** Sets named like the text (server match), biggest full-set gain first. */
  sets: MarketSetSearchHit[];
  /** The window the text named ("90 days"), else null. */
  window: MarketWindow | null;
  /** The window rows are ranked over: the text's / model's, else the toggle's. */
  effectiveWindow: MarketWindow;
  /** Show the window toggle (hidden when the text or model named a window). */
  showWindowToggle: boolean;
  /** A plain name ranked by % change without the model; plain results follow as "Other matches". */
  isDirectRanking: boolean;
  /** "sets rising this month": rank the game's sets instead of searching cards. */
  setRanking: { direction: MoverDirection; window: MarketWindow; data: MarketAnalytics | null; loading: boolean } | null;
  smart: SmartCatalogSearch;
  cards: CatalogCardSearch;
};

/**
 * The Market tab's search. Sets come from the server's set search (every
 * game, the tab's first). A plain name ("charizard") ranks every card that
 * moved, biggest gain first and biggest loss last, with no model call; a
 * sentence ("top 50 charizard gainers 90 days") goes through the smart search
 * and its own sort/window win. "sets rising this month" ranks the game's sets.
 */
export function useMarketSearch(query: string, game: CardGame, tabWindow: MarketWindow): MarketSearch {
  const trimmed = query.trim();
  const active = trimmed.length > 0;
  const parsed = useMemo(() => parseMarketQuery(trimmed), [trimmed]);
  const rankingWindow = parsed.window ?? tabWindow;
  // Same cache as the tab's own read, so the tab's window costs nothing extra.
  const ranked = useMarketAnalytics(game, rankingWindow, parsed.setRanking != null);
  const cards = useCatalogCardSearch({ scope: game });
  const firedRef = useRef<string | null>(null);

  const enabled = active && parsed.setRanking == null;
  const direct = useMemo(
    (): SmartSearchDirectRanking => ({ name: parsed.nameText, sort: 'change_movers', window: rankingWindow }),
    [parsed.nameText, rankingWindow],
  );

  const onSettled = useCallback((settled: SmartSearchSettled) => {
    const isDirect = settled.trigger === 'direct';
    const ranking = isChangeSort(settled.interpretation?.sort);
    capturePostHogEvent(AnalyticsEvent.marketSearchPerformed, {
      intent: isDirect && settled.intent !== 'error' ? 'plain' : settled.intent,
      is_ranking: ranking,
      window: ranking ? settled.interpretation?.window ?? '30d' : null,
      result_count: settled.resultCount,
    });
  }, []);
  const smart = useSmartCatalogSearch({
    direct,
    enabled,
    onSettled,
    query: trimmed,
    rankings: true,
    scope: game,
  });
  const modelPath = smart.kind === 'natural';
  const isDirectRanking = enabled && smart.kind === 'plain' && trimmed.length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    cards.setQuery(parsed.window && !modelPath ? parsed.nameText : trimmed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setQuery is stable.
  }, [trimmed, modelPath]);

  // Questions never reach the smart path; count them once their plain search settles.
  const settledPlain = smart.kind === 'question' && trimmed.length >= MIN_QUERY_LENGTH
    && cards.hasSearched && !cards.isLoading;
  useEffect(() => {
    const key = `${game}|${trimmed}`;
    if (!settledPlain || firedRef.current === key) {
      return;
    }
    firedRef.current = key;
    capturePostHogEvent(AnalyticsEvent.marketSearchPerformed, {
      intent: 'plain',
      is_ranking: false,
      window: null,
      result_count: cards.results.length,
    });
  }, [cards.results.length, game, settledPlain, trimmed]);

  // A sentence's own window wins over the toggle.
  const textWindow = (modelPath && isChangeSort(smart.interpretation?.sort) ? smart.interpretation?.window : null)
    ?? parsed.window;
  const effectiveWindow = textWindow ?? tabWindow;

  // Filler and window words cut ("how is surging sparks doing 90 days" → "surging sparks").
  const setSearch = useMarketSetSearch(parsed.setText, game, effectiveWindow, enabled);

  const setRanking = parsed.setRanking
    ? { data: ranked.data, direction: parsed.setRanking, loading: ranked.data == null && !ranked.failed, window: rankingWindow }
    : null;

  return {
    active,
    cards,
    effectiveWindow,
    isDirectRanking,
    setRanking,
    sets: setSearch.sets,
    showWindowToggle: active && !setRanking && !modelPath && parsed.window == null,
    smart,
    window: parsed.window,
  };
}
