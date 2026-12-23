import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { disabledModulesQueryKey, sessionQueryKey } from './query-keys';
import { dropUnsent } from './unsent-work';

/** Who is here (read again by itself) and what the installation has switched on: the same for all. */
function isForEveryone(key: QueryKey): boolean {
  return [sessionQueryKey, disabledModulesQueryKey].some((own) => own[0] === key[0]);
}

/** Drops everything seen for one person in one company, whichever feature cached it. */
export function dropPersonalCache(queryClient: QueryClient): void {
  dropUnsent();
  queryClient.removeQueries({ predicate: (query) => !isForEveryone(query.queryKey) });
}
