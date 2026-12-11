import { resolveRuntimeAppEnv } from '@/lib/runtime-config';

/**
 * THE `new_tab_layout` SWITCH (docs/home-profile-tabs-refactor-plan-2026-12-02.md):
 * HOME · SCAN · WATCHLIST · CHAT · PROFILE instead of HOME · SEARCH · SCAN · WATCHLIST · SOCIAL.
 *
 * On for every build since production 1.5.0 (owner, 2026-12-09: 1.5.0 ships the
 * new layout; production was off only while 1.3.5 kept the old one).
 * `EXPO_PUBLIC_SPOTLIGHT_NEW_TAB_LAYOUT=0` is the rollback switch.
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
  return appEnv === 'staging' || appEnv === 'development' || appEnv === 'production';
}
