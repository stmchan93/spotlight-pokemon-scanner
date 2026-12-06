import { resolveRuntimeAppEnv } from '@/lib/runtime-config';

/**
 * THE `new_tab_layout` SWITCH (docs/home-profile-tabs-refactor-plan-2026-12-02.md):
 * HOME · SCAN · CHAT · PROFILE instead of HOME · SEARCH · SCAN · WATCHLIST · SOCIAL.
 *
 * On for staging and development, off for production (1.3.5 keeps today's
 * layout). `EXPO_PUBLIC_SPOTLIGHT_NEW_TAB_LAYOUT=1|0` overrides either way.
 * Read once at module load by the tab pager, so it is fixed for the session.
 */
export function isNewTabLayoutEnabled(): boolean {
  // Static member access on purpose: Metro inlines only `process.env.EXPO_PUBLIC_X`
  // reads, so this works in an OTA without an app.config extra mapping.
  const override = (process.env.EXPO_PUBLIC_SPOTLIGHT_NEW_TAB_LAYOUT ?? '').trim();
  if (override === '1') {
    return true;
  }
  if (override === '0') {
    return false;
  }
  // Jest resolves to 'development'; tests opt in through the override so the
  // existing suites keep exercising today's layout.
  if (process.env.NODE_ENV === 'test') {
    return false;
  }
  const appEnv = resolveRuntimeAppEnv();
  return appEnv === 'staging' || appEnv === 'development';
}
