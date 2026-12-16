import { Check } from 'iconoir-react-native';
import { StyleSheet, View } from 'react-native';

import type { AssistantProposedAction } from '@spotlight/api-client';
import { Button, Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { isAssistantLinkAction, isExecutedAssistantAction } from '@/features/assistant/assistant-action-runner';
import { AssistantLinkAction } from '@/features/assistant/components/assistant-link-action';

export type AssistantActionUiState =
  | { status: 'proposed' }
  | { status: 'running' }
  | { status: 'done'; note?: string }
  | { status: 'dismissed' }
  | { status: 'failed'; message: string }
  | { status: 'undoing' }
  | { status: 'undone' };

export function initialActionUiState(action: AssistantProposedAction): AssistantActionUiState {
  if (action.state === 'confirmed' || action.state === 'done') {
    return { status: 'done' };
  }
  if (action.state === 'dismissed') {
    return { status: 'dismissed' };
  }
  if (action.state === 'undone') {
    return { status: 'undone' };
  }
  return { status: 'proposed' };
}

function doneCopy(action: AssistantProposedAction): string {
  switch (action.type) {
    case 'add_to_collection':
      return 'Added to your collection';
    case 'update_holding':
      return 'Collection updated';
    case 'watch_card':
      return action.params.targetPriceUsd != null ? 'On your Watchlist with an alert' : 'Added to your Watchlist';
    case 'remove_holding':
      return 'Removed from your collection';
    case 'move_holding':
      return action.params.collectionName ? `Moved to ${action.params.collectionName}` : 'Moved';
    case 'create_collection':
      return 'Collection created';
    case 'add_tray_to_collection':
      return 'Added to your collection';
    case 'swap_tray_card':
      return 'Changed in your scan tray';
    case 'remove_tray_card':
      return 'Removed from your scan tray';
    case 'add_batch':
      return action.params.target === 'watchlist' ? 'Added to your Watchlist' : 'Added to your collection';
    case 'remove_batch':
      return action.params.target === 'watchlist' ? 'Removed from your Watchlist' : 'Removed from your collection';
    case 'open_settings':
    case 'copy_listing':
    case 'share_link':
      // Link actions render as buttons (AssistantLinkAction), never as a resolved card.
      return '';
  }
}

/** Removes are destructive: red card and a red Remove button. */
export function isDestructiveAction(action: AssistantProposedAction): boolean {
  return action.type === 'remove_holding' || action.type === 'remove_tray_card';
}

type AssistantActionCardProps = {
  action: AssistantProposedAction;
  state: AssistantActionUiState;
  onConfirm: (action: AssistantProposedAction) => void;
  onDismiss: (action: AssistantProposedAction) => void;
  onUndo?: (action: AssistantProposedAction) => void;
};

export function AssistantActionCard({ action, state, onConfirm, onDismiss, onUndo }: AssistantActionCardProps) {
  const theme = useSpotlightTheme();
  const testID = `assistant-action-${action.id}`;

  // A button the phone runs (Open Settings, Copy listing, Share): nothing to confirm.
  if (isAssistantLinkAction(action)) {
    return <AssistantLinkAction action={action} />;
  }

  // A write the server already made (adds, bulk removals, moves, new collections,
  // holding updates): the chat reply says what happened, so no result card and never
  // a Confirm (owner 2026-12-07; ask the chat to undo).
  if (isExecutedAssistantAction(action)) {
    return null;
  }

  const showButtons = state.status === 'proposed' || state.status === 'running' || state.status === 'failed';
  const destructive = isDestructiveAction(action);

  return (
    <View
      style={[
        styles.card,
        destructive
          ? { backgroundColor: theme.colors.red50, borderColor: theme.colors.red100 }
          : { backgroundColor: theme.colors.purple50, borderColor: theme.colors.purple200 },
      ]}
      testID={testID}
    >
      <Text style={theme.typography.bodyStrong}>{action.summary}</Text>
      {state.status === 'failed' ? (
        <Text style={[theme.typography.caption, { color: theme.colors.dangerStrong }]} testID={`${testID}-error`}>
          {state.message}
        </Text>
      ) : null}
      {showButtons ? (
        <View style={styles.buttons}>
          <Button
            disabled={state.status === 'running'}
            label={state.status === 'running' ? 'Working…' : destructive ? 'Remove' : 'Confirm'}
            labelStyleVariant="control"
            onPress={() => onConfirm(action)}
            size="sm"
            style={styles.button}
            testID={`${testID}-confirm`}
            variant={destructive ? 'destructive' : 'dark'}
          />
          <Button
            disabled={state.status === 'running'}
            label="Dismiss"
            labelStyleVariant="control"
            onPress={() => onDismiss(action)}
            size="sm"
            style={styles.button}
            testID={`${testID}-dismiss`}
            variant="outline"
          />
        </View>
      ) : (
        <View style={styles.resolved} testID={`${testID}-${state.status}`}>
          {state.status === 'done' ? (
            <Check color={theme.colors.green500} height={16} strokeWidth={2} width={16} />
          ) : null}
          <Text style={[theme.typography.captionMedium, styles.shrink, { color: theme.colors.gray600 }]}>
            {state.status === 'done' ? doneCopy(action) : 'Dismissed'}
          </Text>
        </View>
      )}
      {state.status === 'done' && state.note ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID={`${testID}-note`}>
          {state.note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    borderWidth: 1,
    gap: spacing.xxs,
    padding: spacing.xs,
  },
  executed: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  executedText: {
    flex: 1,
    gap: spacing.xxxs,
  },
  shrink: {
    flexShrink: 1,
  },
  buttons: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  button: {
    flex: 1,
  },
  resolved: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
});
