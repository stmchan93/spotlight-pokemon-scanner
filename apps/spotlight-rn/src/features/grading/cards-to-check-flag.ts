/**
 * "Cards to check" (docs/grading-gems-plan-2026-12-29.md) is built but switched off
 * everywhere (owner, 2026-12-30). Off = today's "Grade my collection" button and plan.
 * To bring it back: EXPO_PUBLIC_CARDS_TO_CHECK=1 for the app and
 * GRADING_CANDIDATES_ENABLED=1 on the server.
 */
let override: boolean | null = null;

export function isCardsToCheckEnabled(): boolean {
  return override ?? process.env.EXPO_PUBLIC_CARDS_TO_CHECK === '1';
}

/** Dev screens and tests only; null = the build's own setting. */
export function setCardsToCheckOverride(value: boolean | null) {
  override = value;
}
