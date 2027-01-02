import {
  acknowledgeTransmittalRoute,
  createDistributionListRoute,
  type DistributionList,
  downloadAttachmentRoute,
  getTransmittalChoicesRoute,
  getTransmittalRoute,
  listDistributionListsRoute,
  listTransmittalsRoute,
  retireDistributionListRoute,
  type SaveDistributionList,
  type SendFromList,
  sendTransmittalFromListRoute,
  sendTransmittalRoute,
  type SendTransmittal,
  type TransmittalChoices,
  type TransmittalDetail,
  type TransmittalList,
  updateDistributionListRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { saveFile } from '../document-control/file-access';

/** Under the project's key, so it is dropped with the project's own answers. */
const key = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'transmittals'] as const;

export function useTransmittalRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...key(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<TransmittalList> => {
      const { data, status } = await client.call(listTransmittalsRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam },
      });
      if (!('page' in data)) throw unexpectedAnswer(listTransmittalsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Reading one records the caller's first look at it, on the server. */
export function useTransmittal(scope: ProjectScope, projectId: string, transmittalId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...key(scope, projectId), transmittalId],
    queryFn: async ({ signal }): Promise<TransmittalDetail> => {
      const { data, status } = await client.call(getTransmittalRoute, {
        signal,
        params: { projectId, transmittalId },
      });
      if (!('items' in data)) throw unexpectedAnswer(getTransmittalRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useTransmittalChoices(scope: ProjectScope, projectId: string, q: string) {
  const client = useApiClient();
  // The server takes no shorter search.
  const words = q.trim().length >= 2 ? q.trim() : undefined;
  return useQuery({
    queryKey: [...key(scope, projectId), 'choices', words ?? ''],
    queryFn: async ({ signal }): Promise<TransmittalChoices> => {
      const { data, status } = await client.call(getTransmittalChoicesRoute, {
        signal,
        params: { projectId },
        query: { q: words },
      });
      if (!('addressees' in data)) {
        throw unexpectedAnswer(getTransmittalChoicesRoute.operationId, status);
      }
      return data;
    },
  });
}

export function useDistributionLists(scope: ProjectScope, projectId: string, isWanted = true) {
  const client = useApiClient();
  const query = useQuery({
    enabled: isWanted,
    queryKey: [...key(scope, projectId), 'lists'],
    queryFn: async ({ signal }): Promise<readonly DistributionList[]> => {
      const { data, status } = await client.call(listDistributionListsRoute, {
        signal,
        params: { projectId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listDistributionListsRoute.operationId, status);
      }
      return data.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, everything of the feature is read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: key(scope, projectId) });
}

export type Sending =
  | { readonly fromList: false; readonly body: SendTransmittal }
  | { readonly fromList: true; readonly body: SendFromList };

export function useSend(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ fromList, body }: Sending): Promise<TransmittalDetail> => {
      const route = fromList ? sendTransmittalFromListRoute : sendTransmittalRoute;
      const { data, status } = await client.call(route, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['send', body]),
      });
      if (!('items' in data)) throw unexpectedAnswer(route.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export function useAcknowledge(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (transmittalId: string) => {
      await client.call(acknowledgeTransmittalRoute, { params: { projectId, transmittalId } });
    },
    onSettled: refresh,
  });
}

export function useSaveList(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      list,
      body,
    }: {
      readonly list: DistributionList | undefined;
      readonly body: SaveDistributionList;
    }) => {
      await (list
        ? client.call(updateDistributionListRoute, {
            params: { projectId, listId: list.id },
            body,
            ifMatch: list.rowVersion,
          })
        : client.call(createDistributionListRoute, { params: { projectId }, body }));
    },
    onSettled: refresh,
  });
}

export function useRetireList(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (list: DistributionList) => {
      await client.call(retireDistributionListRoute, {
        params: { projectId, listId: list.id },
        ifMatch: list.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

/** Asks for a fresh link each time, as a link expires, and saves the file. */
export function useSaveAttachment(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (attachmentId: string) => {
      const { data, status } = await client.call(downloadAttachmentRoute, {
        params: { projectId, attachmentId },
      });
      if (status !== 200 || !('download' in data)) {
        throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
      }
      saveFile({ url: data.download.url, filename: data.filename });
    },
  });
}
