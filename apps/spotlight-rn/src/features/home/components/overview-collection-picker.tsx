import { useCallback, useRef, useState } from 'react';

import { ALL_COLLECTIONS_ID, type Collection } from '@spotlight/api-client';

import { ConfirmDeleteSheet } from '@/features/cards/components/confirm-delete-sheet';
import type { ActiveCollectionLabel } from '@/features/home/hooks/use-active-collection-label';
import { CollectionPickerSheet } from '@/features/portfolio/components/collection-picker-sheet';
import { HIDDEN_VALUE_MASK, formatAbbreviatedCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { useAppServices } from '@/providers/app-providers';

type OverviewCollectionPickerProps = {
  visible: boolean;
  onClose: () => void;
  collection: ActiveCollectionLabel;
  isSummaryHidden: boolean;
  /** Totals changed (hide/delete): the card re-reads its balance. */
  onTotalsChanged: () => void;
  testID: string;
};

/**
 * The MAIN COLLECTION ⌄ picker on Home → OVERVIEW (Figma 7104:36581). Same
 * sheet and actions as Profile → Collection; the selection is the shared
 * `activeCollectionID`, so both surfaces follow it.
 */
export function OverviewCollectionPicker({
  visible,
  onClose,
  collection,
  isSummaryHidden,
  onTotalsChanged,
  testID,
}: OverviewCollectionPickerProps) {
  const { spotlightRepository, activeCollectionID, setActiveCollectionID } = useAppServices();
  const { snapshot, setSnapshot, reload, isReloading } = collection;
  const [pendingDelete, setPendingDelete] = useState<Collection | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // The confirm is its own modal; it can only open once the picker's is gone (iOS).
  const pendingDismissActionRef = useRef<(() => void) | null>(null);

  const formatValue = useCallback(
    (value: number) => (isSummaryHidden ? HIDDEN_VALUE_MASK : formatAbbreviatedCurrency(value)),
    [isSummaryHidden],
  );

  const handleCreate = useCallback(
    async (name: string) => {
      const created = await spotlightRepository.createCollection(name);
      setSnapshot((current) =>
        current
          ? { ...current, collections: [...current.collections, created] }
          : { collections: [created], defaultCollectionID: created.id, all: { cardCount: 0, totalValue: 0 } },
      );
      setActiveCollectionID(created.id);
      void reload();
    },
    [reload, setActiveCollectionID, setSnapshot, spotlightRepository],
  );

  const handleRename = useCallback(
    async (collectionID: string, name: string) => {
      await spotlightRepository.updateCollection({ collectionID, name });
      setSnapshot((current) =>
        current
          ? {
              ...current,
              collections: current.collections.map((entry) => (entry.id === collectionID ? { ...entry, name } : entry)),
            }
          : current,
      );
    },
    [setSnapshot, spotlightRepository],
  );

  const setHidden = useCallback(
    (collectionID: string, hidden: boolean) =>
      setSnapshot((current) =>
        current
          ? {
              ...current,
              collections: current.collections.map((entry) => (entry.id === collectionID ? { ...entry, hidden } : entry)),
            }
          : current,
      ),
    [setSnapshot],
  );

  const handleToggleHidden = useCallback(
    (target: Collection) => {
      setHidden(target.id, !target.hidden);
      void (async () => {
        try {
          await spotlightRepository.updateCollection({ collectionID: target.id, hidden: !target.hidden });
          onTotalsChanged();
        } catch {
          setHidden(target.id, target.hidden);
        }
        void reload();
      })();
    },
    [onTotalsChanged, reload, setHidden, spotlightRepository],
  );

  const handleRequestDelete = useCallback(
    (target: Collection) => {
      setDeleteError(null);
      pendingDismissActionRef.current = () => setPendingDelete(target);
      onClose();
    },
    [onClose],
  );

  const handleDismissed = useCallback(() => {
    const run = pendingDismissActionRef.current;
    pendingDismissActionRef.current = null;
    run?.();
  }, []);

  const handleConfirmDelete = useCallback(() => {
    const target = pendingDelete;
    if (!target) {
      return;
    }
    setIsDeleting(true);
    void (async () => {
      try {
        await spotlightRepository.deleteCollection(target.id);
        setPendingDelete(null);
        if (activeCollectionID === target.id) {
          const remaining = snapshot?.collections.find((entry) => entry.id !== target.id);
          setActiveCollectionID(remaining?.id ?? ALL_COLLECTIONS_ID);
        }
        onTotalsChanged();
        void reload();
      } catch {
        setDeleteError('Could not delete that collection. Try again.');
      } finally {
        setIsDeleting(false);
      }
    })();
  }, [activeCollectionID, onTotalsChanged, pendingDelete, reload, setActiveCollectionID, snapshot, spotlightRepository]);

  return (
    <>
      <CollectionPickerSheet
        activeCollectionID={activeCollectionID}
        allTotals={snapshot?.all ?? { cardCount: 0, totalValue: 0 }}
        collections={snapshot?.collections ?? []}
        formatValue={formatValue}
        loading={isReloading}
        onClose={onClose}
        onCreateCollection={handleCreate}
        onDismissed={handleDismissed}
        onRenameCollection={handleRename}
        onRequestDelete={handleRequestDelete}
        onSelectCollection={setActiveCollectionID}
        onToggleHidden={handleToggleHidden}
        testID={`${testID}-picker`}
        visible={visible}
      />
      <ConfirmDeleteSheet
        confirmPending={isDeleting}
        message={
          pendingDelete
            ? `${
                pendingDelete.cardCount > 0
                  ? `"${pendingDelete.name}" will be deleted along with all of its cards. Are you sure you want to continue?`
                  : `"${pendingDelete.name}" will be deleted. Are you sure you want to continue?`
              }${deleteError ? `\n\n${deleteError}` : ''}`
            : undefined
        }
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        testID={`${testID}-delete-confirm`}
        title="Delete collection"
        visible={pendingDelete !== null}
      />
    </>
  );
}
