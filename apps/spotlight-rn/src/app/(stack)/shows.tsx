import { useLocalSearchParams, useRouter } from 'expo-router';

import { AllShowsScreen } from '@/features/events/screens/all-shows-screen';

function flag(value: string | string[] | undefined): boolean {
  return (Array.isArray(value) ? value[0] : value) === '1';
}

/**
 * `/shows` — ALL SHOWS, VIEW ALL / FIND MORE SHOWS from the SHOW tabs.
 * `?saved=1` / `?past=1` open with those filters on. `/events` still lands on Home → SHOW.
 */
export default function AllShowsRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ saved?: string | string[]; past?: string | string[] }>();
  return (
    <AllShowsScreen
      initialPastOnly={flag(params.past)}
      initialSavedOnly={flag(params.saved)}
      onBack={() => router.back()}
    />
  );
}
