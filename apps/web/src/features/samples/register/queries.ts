import {
  addCustodyEventRoute,
  type ApprovedSampleChoices,
  type ApprovedSampleDetail,
  type ApprovedSamplePage,
  type CustodyEventRequest,
  type CustodyLog,
  getApprovedSampleChoicesRoute,
  getApprovedSampleRoute,
  listApprovedSamplesRoute,
  listCustodyEventsRoute,
  saveApprovedSampleAreasRoute,
  withdrawApprovedSampleRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';
import type { RegisterView } from './register-view';

/** Under the project's key, so it is dropped with the project's own answers. */
const samplesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'approved-samples'] as const;

export function useRegister(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...samplesKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<ApprovedSamplePage> => {
      const { data, status } = await client.call(listApprovedSamplesRoute, {
        signal,
        params: { projectId },
        query: {
          status: view.status,
          q: view.q,
          locationNodeId: view.place,
          after: pageParam === '' ? undefined : pageParam,
        },
      });
      if (!('data' in data)) throw unexpectedAnswer(listApprovedSamplesRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useEntry(scope: ProjectScope, projectId: string, approvedSampleId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...samplesKey(scope, projectId), approvedSampleId],
    queryFn: async ({ signal }): Promise<ApprovedSampleDetail> => {
      const { data, status } = await client.call(getApprovedSampleRoute, {
        signal,
        params: { projectId, approvedSampleId },
      });
      if (!('versions' in data)) {
        throw unexpectedAnswer(getApprovedSampleRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCustody(scope: ProjectScope, projectId: string, approvedSampleId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...samplesKey(scope, projectId), approvedSampleId, 'custody'],
    queryFn: async ({ signal }): Promise<CustodyLog> => {
      const { data, status } = await client.call(listCustodyEventsRoute, {
        signal,
        params: { projectId, approvedSampleId },
      });
      if (!('data' in data)) throw unexpectedAnswer(listCustodyEventsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...samplesKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<ApprovedSampleChoices> => {
      const { data, status } = await client.call(getApprovedSampleChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('companies' in data)) {
        throw unexpectedAnswer(getApprovedSampleChoicesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the register and the entry are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: samplesKey(scope, projectId) });
}

type Entry = Pick<ApprovedSampleDetail, 'id' | 'rowVersion'>;

export function useRecordCustody(scope: ProjectScope, projectId: string, entryId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CustodyEventRequest): Promise<void> => {
      await client.call(addCustodyEventRoute, {
        params: { projectId, approvedSampleId: entryId },
        body,
        idempotencyKey: keyFor(['custody', entryId, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useWithdraw(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ entry, reason }: { entry: Entry; reason: string }): Promise<void> => {
      await client.call(withdrawApprovedSampleRoute, {
        params: { projectId, approvedSampleId: entry.id },
        body: { reason },
        ifMatch: entry.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

export function useSavePlaces(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      entry,
      appliesProjectWide,
      locationNodeIds,
    }: {
      entry: Entry;
      appliesProjectWide: boolean;
      locationNodeIds: readonly string[];
    }): Promise<void> => {
      await client.call(saveApprovedSampleAreasRoute, {
        params: { projectId, approvedSampleId: entry.id },
        body: { appliesProjectWide, locationNodeIds: [...locationNodeIds] },
        ifMatch: entry.rowVersion,
      });
    },
    onSettled: refresh,
  });
}
