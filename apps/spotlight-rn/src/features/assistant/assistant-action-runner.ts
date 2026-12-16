import {
  buildWatchKey,
  deckConditionOptions,
  isAssistantRequestError,
  type AssistantCardRef,
  type AssistantConditionCode,
  type AssistantLinkActionType,
  type AssistantProposedAction,
  type DeckConditionCode,
  type InventoryCardEntry,
  type SpotlightRepository,
} from '@spotlight/api-client';

import { invalidateCardDetailCache } from '@/features/cards/card-detail-prefetch';
import {
  getScanTrayAssistantBridge,
  TRAY_GONE_MESSAGE,
  TRAY_ROW_GONE_MESSAGE,
  type ScanTrayAssistantBridge,
} from '@/features/scanner/scan-tray-assistant-bridge';
import type { WatchlistCardBasics, WatchlistStore } from '@/features/wishlist/watchlist-store';
import { AnalyticsEvent, watchlistKindForCardId } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

/*
  Confirm on a ProposedAction runs the SAME repository call the app's own
  Add / Edit / Watch controls run (contract table in
  docs/ai-chat-contracts-2026-11-17.md), then the same post-success cache work
  those controls do. The chat backend never writes a proposal; it only records
  the outcome afterwards (`setAssistantActionState`, done by the caller).
  Exception: a fully specified add arrives already executed (state `done`);
  the app only refreshes its caches and offers Undo.
*/

export type AssistantActionDeps = {
  repository: SpotlightRepository;
  /** Collection the Collection tab is scoped to — PDP adds land there too. */
  activeCollectionID: string;
  inventoryEntriesCache: InventoryCardEntry[] | null;
  prependOptimisticInventoryEntry: (entry: InventoryCardEntry) => void;
  removeOptimisticInventoryEntries: (ids: string[]) => void;
  refreshData: () => void;
  watchlistStore: WatchlistStore;
  /** Cards shown with the action's message, for optimistic rows. */
  cards: AssistantCardRef[];
  /** The live scan tray (tray actions); defaults to the mounted scanner's bridge. */
  scanTray?: ScanTrayAssistantBridge | null;
};

/** `note`: a partial result worth saying (e.g. some tray rows had already left). */
export type AssistantActionOutcome =
  | { status: 'done'; note?: string }
  | { status: 'failed'; message: string };

export class AssistantActionError extends Error {}

export function deckConditionFromAssistant(code: AssistantConditionCode | null): DeckConditionCode | null {
  if (!code) {
    return null;
  }
  return deckConditionOptions.find((option) => option.shortLabel === code)?.code ?? null;
}

function watchlistBasicsFromCardRef(card: AssistantCardRef | undefined, cardId: string): WatchlistCardBasics | null {
  if (!card || card.cardId !== cardId) {
    return null;
  }
  return {
    cardId: card.cardId,
    name: card.name,
    cardNumber: card.number,
    setName: card.setName,
    imageUrl: card.imageSmallUrl ?? '',
    smallImageUrl: card.imageSmallUrl,
    marketPrice: card.priceUsd,
    currencyCode: 'USD',
    isOwned: (card.quantityOwned ?? 0) > 0,
  };
}

async function findHolding(deps: AssistantActionDeps, holdingId: string) {
  const cached = deps.inventoryEntriesCache?.find((entry) => entry.id === holdingId);
  if (cached) {
    return cached;
  }
  const entries = await deps.repository.getInventoryEntries();
  return entries.find((entry) => entry.id === holdingId) ?? null;
}

async function runAddToCollection(
  action: Extract<AssistantProposedAction, { type: 'add_to_collection' }>,
  deps: AssistantActionDeps,
) {
  const { params } = action;
  const isSlab = Boolean(params.grader);
  const condition = isSlab ? null : deckConditionFromAssistant(params.condition) ?? 'near_mint';
  const addedAt = new Date().toISOString();
  const slabContext = isSlab
    ? { grader: params.grader as string, grade: params.grade, certNumber: null, variantName: params.variantName }
    : null;
  const response = await deps.repository.createInventoryEntry({
    cardID: params.cardId,
    slabContext,
    variantName: isSlab ? null : params.variantName,
    condition,
    quantity: Math.max(1, params.quantity),
    sourceScanID: null,
    selectionSource: 'assistant',
    addedAt,
    collectionID: params.collectionId ?? deps.activeCollectionID,
  });

  // Same optimistic insert the PDP's ADD ITEM does: real entry id, so the
  // background refetch reconciles instead of duplicating.
  const card = deps.cards.find((candidate) => candidate.cardId === params.cardId);
  if (card) {
    const option = condition ? deckConditionOptions.find((entry) => entry.code === condition) ?? null : null;
    deps.prependOptimisticInventoryEntry({
      id: response.deckEntryID,
      cardId: card.cardId,
      name: card.name,
      cardNumber: card.number,
      setName: card.setName,
      imageUrl: card.imageSmallUrl ?? '',
      smallImageUrl: card.imageSmallUrl,
      // A slab's price is its grade's; leave it to the refetch.
      marketPrice: isSlab ? 0 : card.priceUsd ?? 0,
      hasMarketPrice: !isSlab && card.priceUsd != null,
      currencyCode: 'USD',
      quantity: Math.max(1, params.quantity),
      addedAt: response.addedAt || addedAt,
      kind: isSlab ? 'graded' : 'raw',
      variantName: params.variantName,
      conditionCode: condition,
      conditionLabel: option?.label ?? null,
      conditionShortLabel: option?.shortLabel ?? null,
      slabContext,
    });
  }
  invalidateCardDetailCache(params.cardId);
  deps.refreshData();
}

async function runUpdateHolding(
  action: Extract<AssistantProposedAction, { type: 'update_holding' }>,
  deps: AssistantActionDeps,
) {
  const { params } = action;
  const entry = await findHolding(deps, params.holdingId);
  if (!entry) {
    throw new AssistantActionError("That card isn't in your collection anymore.");
  }
  const nextCondition = deckConditionFromAssistant(params.condition);
  const conditionChanges = nextCondition != null && nextCondition !== (entry.conditionCode ?? 'near_mint');

  if (conditionChanges) {
    if (entry.kind !== 'raw') {
      throw new AssistantActionError("Graded cards don't have a condition to change.");
    }
    // The PDP edit sheet's path: replace (condition is part of the holding's
    // identity) carrying everything else verbatim, then re-write the cost basis
    // because replace re-derives it from `unitPrice`.
    const costBasis = entry.costBasisPerUnit ?? null;
    const result = await deps.repository.replacePortfolioEntry({
      deckEntryID: entry.id,
      cardID: entry.cardId,
      slabContext: entry.slabContext ?? null,
      variantName: entry.variantName ?? null,
      condition: nextCondition,
      quantity: params.quantity ?? entry.quantity,
      unitPrice: costBasis ?? 0,
      currencyCode: entry.currencyCode || 'USD',
      updatedAt: new Date().toISOString(),
    });
    await deps.repository.updateDeckEntryCostBasis({
      deckEntryID: result.deckEntryID,
      costBasisPerUnit: costBasis,
    });
    if (result.deckEntryID !== entry.id) {
      deps.removeOptimisticInventoryEntries([entry.id]);
    }
  } else if (params.quantity != null && params.quantity !== entry.quantity) {
    await deps.repository.setPortfolioEntryQuantity({
      deckEntryID: entry.id,
      quantity: Math.max(1, params.quantity),
    });
  }
  invalidateCardDetailCache(entry.cardId);
  deps.refreshData();
}

async function runWatchCard(
  action: Extract<AssistantProposedAction, { type: 'watch_card' }>,
  deps: AssistantActionDeps,
) {
  const { cardId, variant, targetPriceUsd } = action.params;
  const record = await deps.repository.setCardFavorite(cardId, true, { variant });
  if (!record.isFavorite) {
    throw new AssistantActionError("Couldn't add it to your Watchlist.");
  }
  const watchVariant = record.watchVariant ?? variant ?? null;
  deps.watchlistStore.applyWatchWrite(
    { ...record, watchVariant },
    watchlistBasicsFromCardRef(deps.cards.find((card) => card.cardId === cardId), cardId),
  );
  capturePostHogEvent(AnalyticsEvent.watchlistItemAdded, {
    source: 'assistant',
    kind: watchlistKindForCardId(cardId),
    has_printing: variant != null,
  });
  invalidateCardDetailCache(cardId);

  if (targetPriceUsd == null) {
    return;
  }
  const targetPriceCents = Math.round(targetPriceUsd * 100);
  const result = await deps.repository.setCardFavoriteTarget(cardId, targetPriceCents, { variant });
  if (result.status !== 'ok') {
    throw new AssistantActionError("Added to your Watchlist, but the price alert didn't save.");
  }
  const watchKey = buildWatchKey(cardId, watchVariant);
  deps.watchlistStore.setEntries((entries) =>
    entries.map((entry) => (
      entry.watchKey === watchKey ? { ...entry, targetPriceCents: result.target.targetPriceCents } : entry
    )),
  );
  capturePostHogEvent(AnalyticsEvent.watchTargetSet, { source: 'assistant', cleared: false });
}

async function runRemoveHolding(
  action: Extract<AssistantProposedAction, { type: 'remove_holding' }>,
  deps: AssistantActionDeps,
) {
  const { params } = action;
  const entry = await findHolding(deps, params.holdingId);
  if (!entry) {
    throw new AssistantActionError("That card isn't in your collection anymore.");
  }
  const remaining = entry.quantity - params.quantity;
  // Same calls as the Collection ⋯ menu: delete the holding, or lower its quantity.
  if (params.removeAll || remaining <= 0) {
    await deps.repository.deletePortfolioEntry({ deckEntryID: entry.id });
    deps.removeOptimisticInventoryEntries([entry.id]);
  } else {
    await deps.repository.setPortfolioEntryQuantity({ deckEntryID: entry.id, quantity: remaining });
  }
  invalidateCardDetailCache(entry.cardId);
  deps.refreshData();
}

async function moveHolding(deps: AssistantActionDeps, holdingId: string, collectionID: string, quantity: number | null) {
  const result = await deps.repository.movePortfolioEntry({ deckEntryID: holdingId, collectionID, quantity });
  invalidateCardDetailCache(result.cardID);
  return result;
}

async function runMoveHolding(
  action: Extract<AssistantProposedAction, { type: 'move_holding' }>,
  deps: AssistantActionDeps,
) {
  const { params } = action;
  await moveHolding(deps, params.holdingId, params.collectionId, params.quantity);
  deps.refreshData();
}

async function runCreateCollection(
  action: Extract<AssistantProposedAction, { type: 'create_collection' }>,
  deps: AssistantActionDeps,
) {
  const collection = await deps.repository.createCollection(action.params.name);
  for (const holdingId of action.params.holdingIds) {
    await moveHolding(deps, holdingId, collection.id, null);
  }
  deps.refreshData();
}

/*
  Tray actions are CLIENT-side: the scan tray is the scanner's own state. They
  run through the mounted scanner's bridge, i.e. the tray's own handlers (ADD
  path, change-match, swipe-delete). No scanner, or a row that no longer shows
  the card the action names → an honest "not in your scan tray anymore".
*/
async function runTrayAction(
  action: Extract<AssistantProposedAction, { type: 'add_tray_to_collection' | 'swap_tray_card' | 'remove_tray_card' }>,
  deps: AssistantActionDeps,
): Promise<AssistantActionOutcome> {
  const tray = deps.scanTray === undefined ? getScanTrayAssistantBridge() : deps.scanTray;
  if (!tray) {
    throw new AssistantActionError(
      action.type === 'add_tray_to_collection' && action.params.rows.length > 1 ? TRAY_GONE_MESSAGE : TRAY_ROW_GONE_MESSAGE,
    );
  }
  const outcome = action.type === 'add_tray_to_collection'
    ? await tray.addRows(action.params.rows)
    : action.type === 'swap_tray_card'
      ? tray.swapCard(action.params)
      : tray.removeRow(action.params);
  if (outcome.status === 'failed') {
    throw new AssistantActionError(outcome.message);
  }
  if (action.type === 'add_tray_to_collection') {
    action.params.rows.forEach((row) => invalidateCardDetailCache(row.cardId));
  }
  return outcome;
}

/** Runs the real write for one action. Never throws. */
export async function runAssistantAction(
  action: AssistantProposedAction,
  deps: AssistantActionDeps,
): Promise<AssistantActionOutcome> {
  try {
    switch (action.type) {
      case 'add_to_collection':
        await runAddToCollection(action, deps);
        break;
      case 'update_holding':
        await runUpdateHolding(action, deps);
        break;
      case 'watch_card':
        await runWatchCard(action, deps);
        break;
      case 'remove_holding':
        await runRemoveHolding(action, deps);
        break;
      case 'move_holding':
        await runMoveHolding(action, deps);
        break;
      case 'create_collection':
        await runCreateCollection(action, deps);
        break;
      case 'add_tray_to_collection':
      case 'swap_tray_card':
      case 'remove_tray_card':
        return await runTrayAction(action, deps);
      case 'add_batch':
      case 'remove_batch':
        // The server already ran the batch; there is nothing to confirm.
        break;
      case 'open_settings':
      case 'copy_listing':
      case 'share_link':
        // Buttons, not writes (AssistantLinkActionRow); never confirmed.
        break;
    }
    return { status: 'done' };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof AssistantActionError ? error.message : "Couldn't do that right now. Try again.",
    };
  }
}

/** A link action (Open Settings, Copy listing, Share): a button, never a confirm card. */
export function isAssistantLinkAction(
  action: AssistantProposedAction,
): action is Extract<AssistantProposedAction, { type: AssistantLinkActionType }> {
  return action.type === 'open_settings' || action.type === 'copy_listing' || action.type === 'share_link';
}

/**
 * A write the server already made (direct add, batch, and now moves, new collections and
 * holding updates): never Confirm. Link actions are never writes.
 */
export function isExecutedAssistantAction(action: AssistantProposedAction): boolean {
  return !isAssistantLinkAction(action) && (action.state === 'done' || action.state === 'undone');
}

/**
 * After a server-side write (a direct add, a batch add or removal, a move, a new
 * collection, a holding update) or its undo: the cache work the Confirm path does after
 * its write. A Watchlist batch marks the Watchlist stale so its next focus re-reads it.
 * `refreshData` also covers the collection pickers: they re-read the collections list
 * each time they open, so a collection the chat created shows up there.
 */
export function refreshAfterExecutedAdd(
  action: AssistantProposedAction,
  deps: Pick<AssistantActionDeps, 'refreshData'> & {
    watchlistStore?: Pick<WatchlistStore, 'markStale'>;
    /** Maps a holding id to its card for the card-page cache; optional. */
    inventoryEntriesCache?: InventoryCardEntry[] | null;
  },
) {
  if (isAssistantLinkAction(action)) {
    return;
  }
  const invalidateHolding = (holdingId: string) => {
    const entry = deps.inventoryEntriesCache?.find((candidate) => candidate.id === holdingId);
    if (entry) {
      invalidateCardDetailCache(entry.cardId);
    }
  };
  if (action.type === 'add_to_collection') {
    invalidateCardDetailCache(action.params.cardId);
  }
  if (action.type === 'move_holding') {
    if (action.params.cardId) {
      invalidateCardDetailCache(action.params.cardId);
    } else {
      invalidateHolding(action.params.holdingId);
    }
  }
  if (action.type === 'update_holding') {
    invalidateHolding(action.params.holdingId);
  }
  if (action.type === 'create_collection') {
    action.params.holdingIds.forEach(invalidateHolding);
  }
  if (action.type === 'add_batch' || action.type === 'remove_batch') {
    action.params.cardIds.forEach((cardId) => invalidateCardDetailCache(cardId));
    if (action.params.target === 'watchlist') {
      deps.watchlistStore?.markStale();
      return;
    }
  }
  deps.refreshData();
}

const undoErrorCopy: Partial<Record<string, string>> = {
  undo_expired: 'Undo is only available for 24 hours.',
  cannot_undo: "That card isn't in your collection anymore.",
  not_undoable: "This change can't be undone here.",
};

export type AssistantUndoOutcome =
  | { status: 'undone'; action: AssistantProposedAction }
  | { status: 'failed'; message: string };

/** Undo a server-executed add, then refresh like any collection write. Never throws. */
export async function undoExecutedAdd(
  action: AssistantProposedAction,
  deps: Pick<AssistantActionDeps, 'repository' | 'refreshData'> & { watchlistStore?: Pick<WatchlistStore, 'markStale'> },
): Promise<AssistantUndoOutcome> {
  try {
    const updated = await deps.repository.undoAssistantAction(action.id);
    refreshAfterExecutedAdd(action, deps);
    return { status: 'undone', action: updated };
  } catch (error) {
    const code = isAssistantRequestError(error) ? error.code : null;
    return { status: 'failed', message: (code && undoErrorCopy[code]) || "Couldn't undo that. Try again." };
  }
}
