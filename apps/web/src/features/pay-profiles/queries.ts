import {
  payProfileRoutes,
  type PayPerson,
  type PayProfilePage,
  type RouteContract,
  type SavePayProfile,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { useSignedInUser } from '../auth/session-context';

/** One company's workers and terms, never read by another person or company. */
function useProfilesKey() {
  const user = useSignedInUser();
  const organisationId = user.organisationId ?? '';
  return {
    organisationId,
    key: ['company', user.identityId, organisationId, 'pay-terms'] as const,
    mayView: user.companyPermissions.includes('payroll:view'),
  };
}

export function usePayProfiles() {
  const client = useApiClient();
  const { organisationId, key, mayView } = useProfilesKey();
  const query = useInfiniteQuery({
    queryKey: key,
    enabled: mayView,
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }) => {
      const route: RouteContract = payProfileRoutes.list;
      const { data, status } = await client.call(route, {
        signal,
        params: { organisationId },
        query: { cursor: pageParam || undefined },
      });
      if (status !== 200) throw unexpectedAnswer(route.operationId, status);
      return data as PayProfilePage;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const data = unlessRefused(query.data, query.error);
  return {
    ...query,
    mayView,
    data,
    people: data?.pages.flatMap((page) => page.items) ?? [],
    mayEdit: data?.pages[0]?.mayEdit === true,
  };
}

/** Adds a revision of one worker's terms. Whatever the answer, the list is read again. */
export function useSavePayProfile() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { organisationId, key } = useProfilesKey();
  return useMutation({
    mutationFn: async ({ workerId, terms }: { workerId: string; terms: SavePayProfile }) => {
      const route: RouteContract = payProfileRoutes.save;
      const { data, status } = await client.call(route, {
        params: { organisationId, workerId },
        body: terms,
      });
      if (status !== 200) throw unexpectedAnswer(route.operationId, status);
      return data as PayPerson;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
