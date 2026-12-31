import type { AgeAccess } from '@/features/age/age-signals';
import { supabase } from '@/lib/supabase';

/**
 * Tells the server whether this account's DMs are limited, never why or what age. Only a real
 * answer changes it: leaving a covered state must not lift a 14-year-old's limit.
 */
export async function syncDmLimit(access: AgeAccess): Promise<void> {
  if (!supabase || access === 'exempt' || access === 'unknown') {
    return;
  }
  try {
    await supabase.rpc('set_my_dm_limit', { p_limited: access !== 'adult' });
  } catch {
    // Sent again on the next launch.
  }
}
