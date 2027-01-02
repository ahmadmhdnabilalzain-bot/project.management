import { payRunRoutes, type PayRun, type PayRunPage, type RouteContract } from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { useSignedInUser } from '../auth/session-context';

export type PayRunStep = 'submit' | 'approve' | 'return';

/** One company's run of a month, never read by another person or company. */
function useRunKey(month: string) {
  const user = useSignedInUser();
  const organisationId = user.organisationId ?? '';
  return {
    params: { organisationId, month },
    key: ['company', user.identityId, organisationId, 'pay-run', month] as const,
    mayView: user.companyPermissions.includes('payroll:view'),
  };
}

/** The run of `month`, its lines read page by page on demand. */
export function usePayRun(month: string) {
  const client = useApiClient();
  const { params, key, mayView } = useRunKey(month);
  const query = useInfiniteQuery({
    queryKey: key,
    enabled: mayView && month !== '',
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }) => {
      const route: RouteContract = payRunRoutes.get;
      const { data, status } = await client.call(route, {
        signal,
        params,
        query: { cursor: pageParam || undefined },
      });
      if (status !== 200) throw unexpectedAnswer(route.operationId, status);
      return data as PayRunPage;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  const data = unlessRefused(query.data, query.error);
  const run = data?.pages[0];
  // Nobody acts on lines of two versions: if the run changed between pages, all are read again.
  const isMixed = data?.pages.some((page) => page.rowVersion !== run?.rowVersion) ?? false;
  const { refetch, isFetching } = query;
  useEffect(() => {
    if (isMixed && !isFetching) void refetch();
  }, [isMixed, isFetching, refetch]);
  return {
    ...query,
    mayView,
    run,
    isMixed,
    lines: data?.pages.flatMap((page) => page.lines) ?? [],
  };
}

/** One step of the run. Whatever the answer, the run is read again. */
export function usePayRunStep(month: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { params, key } = useRunKey(month);
  return useMutation({
    mutationFn: async ({
      step,
      rowVersion,
      reason,
    }: {
      step: PayRunStep;
      rowVersion: number;
      reason?: string;
    }) => {
      const route: RouteContract = payRunRoutes[step];
      const { data, status } = await client.call(route, {
        params,
        ifMatch: rowVersion,
        ...(reason === undefined ? {} : { body: { reason } }),
      });
      if (status !== 200) throw unexpectedAnswer(route.operationId, status);
      return data as PayRun;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
