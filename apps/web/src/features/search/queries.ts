import {
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  SEARCH_QUERY_MIN,
  searchRoute,
  type SearchResponse,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import type { SearchView } from './view';

export function useSearchResults(scope: ProjectScope, projectId: string, { q, kind }: SearchView) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'search', q, kind],
    enabled: q !== undefined && q.length >= SEARCH_QUERY_MIN,
    // The right to a record can be taken away at any moment: no answer is kept for later.
    gcTime: 0,
    queryFn: async ({ signal }): Promise<SearchResponse> => {
      const { data, status } = await client.call(searchRoute, {
        signal,
        params: { projectId },
        query: { q: q ?? '', kind, limit: String(kind ? MAX_SEARCH_LIMIT : DEFAULT_SEARCH_LIMIT) },
      });
      if (!('groups' in data)) throw unexpectedAnswer(searchRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
