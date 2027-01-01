import {
  listSubmittalWorkPackagesRoute,
  MAX_WORK_PACKAGE_LIST_LIMIT,
  type NamedWorkPackage,
  type SubmittalWorkPackage,
  type SubmittalWorkPackagePage,
} from '@pm/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

// The project is in the key: another project's packages are never offered.
const workPackagesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'work-packages'] as const;

/** Reads the list again, when the server refused what it last offered. */
export function useReloadWorkPackages(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => void queries.invalidateQueries({ queryKey: workPackagesKey(scope, projectId) });
}

/** The work packages a submittal of one project may name, in tree order. */
export function useWorkPackages(
  scope: ProjectScope,
  projectId: string,
  nodeType: 'package' | 'activity' = 'package',
) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...workPackagesKey(scope, projectId), nodeType],
    queryFn: async ({ signal }): Promise<SubmittalWorkPackage[]> => {
      const all: SubmittalWorkPackage[] = [];
      let cursor: string | undefined;
      do {
        const { data, status } = await client.call(listSubmittalWorkPackagesRoute, {
          signal,
          params: { projectId },
          query: { cursor, limit: String(MAX_WORK_PACKAGE_LIST_LIMIT), nodeType },
        });
        if (status !== 200) {
          throw unexpectedAnswer(listSubmittalWorkPackagesRoute.operationId, status);
        }
        const page: SubmittalWorkPackagePage = data;
        all.push(...page.data);
        cursor = page.page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return all;
    },
  });
}

/**
 * "ST · Structure / L1 · Slab": what a package is part of, then the package, since codes are unique
 * only by path. Names are in the reader's language where there is one.
 */
export function useWorkPackageName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ parents, ...node }: NamedWorkPackage) =>
    [...parents, node]
      .map(({ code, nameEn, nameAr }) => `${code} · ${isArabic ? (nameAr ?? nameEn) : nameEn}`)
      .join(' / ');
}
