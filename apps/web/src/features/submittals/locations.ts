import {
  listProjectLocationsRoute,
  type LocationChoice,
  type LocationPage,
  type NamedWorkPackage,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

/** The largest page the route takes. */
const PAGE_SIZE = '500';

/** One location with what it is part of, named as a work package is. */
export type NamedLocation = NamedWorkPackage & { readonly id: string };

/** The list is in tree order with a parent before its children, which is all this needs. */
function withParents(rows: readonly LocationChoice[]): NamedLocation[] {
  const seen = new Map<string, NamedLocation>();
  for (const { id, code, nameEn, nameAr, parentId } of rows) {
    const above = parentId === null ? undefined : seen.get(parentId);
    const parents = above
      ? [...above.parents, { code: above.code, nameEn: above.nameEn, nameAr: above.nameAr }]
      : [];
    seen.set(id, { id, code, nameEn, nameAr, parents });
  }
  return [...seen.values()];
}

/** The locations of the project, in tree order. */
export function useSubmittalLocations(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'submittal-locations'],
    queryFn: async ({ signal }): Promise<NamedLocation[]> => {
      const all: LocationChoice[] = [];
      let cursor: string | undefined;
      do {
        const { data, status } = await client.call(listProjectLocationsRoute, {
          signal,
          params: { projectId },
          query: { cursor, limit: PAGE_SIZE },
        });
        if (status !== 200) {
          throw unexpectedAnswer(listProjectLocationsRoute.operationId, status);
        }
        const page: LocationPage = data;
        all.push(...page.data);
        cursor = page.page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return withParents(all);
    },
  });
}
