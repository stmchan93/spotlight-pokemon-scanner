import { SearchSurface } from '@/features/catalog/search-surface';

/** Search as the /catalog/search sheet (only the dev screens render `mode="tab"`). */
export default function ExpansionBrowserRoute() {
  return <SearchSurface mode="sheet" />;
}
