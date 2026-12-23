import {
  listSubmittalWorkPackagesRoute,
  MAX_WORK_PACKAGE_LIST_LIMIT,
  type SubmittalWorkPackage,
  type SubmittalWorkPackagePage,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

/** The work packages a submittal of one project may name, in tree order. */
export function useWorkPackages(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    // The project is in the key: another project's packages are never offered.
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'work-packages'],
    queryFn: async ({ signal }): Promise<SubmittalWorkPackage[]> => {
      const all: SubmittalWorkPackage[] = [];
      let cursor: string | undefined;
      do {
        const { data, status } = await client.call(listSubmittalWorkPackagesRoute, {
          signal,
          params: { projectId },
          query: { cursor, limit: String(MAX_WORK_PACKAGE_LIST_LIMIT) },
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

/** "ST · Structure", with the name in the reader's language where there is one. */
export function useWorkPackageName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ code, nameEn, nameAr }: Pick<SubmittalWorkPackage, 'code' | 'nameEn' | 'nameAr'>) =>
    `${code} · ${isArabic ? (nameAr ?? nameEn) : nameEn}`;
}
