import {
  answerRfiRoute,
  closeRfiRoute,
  createRfiRoute,
  type CreateRfiRequest,
  getRfiRoute,
  issueRfiRoute,
  listRfiPartiesRoute,
  openRfiAnswerFilesRoute,
  listRfisRoute,
  redirectRfiRoute,
  removeRfiAnswerFileRoute,
  reopenRfiRoute,
  replyRfiRoute,
  requestRfiClarificationRoute,
  type RfiAction,
  type RfiDetail,
  type RfiListResponse,
  type RfiParties,
  updateRfiRoute,
  type UpdateRfiRequest,
  voidRfiRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import type { RegisterView } from './register-view';

/** Under the project's key, so it is dropped with the project's own answers. */
const rfisKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'rfis'] as const;

export function useRfiRegister(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...rfisKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<RfiListResponse> => {
      const { data, status } = await client.call(listRfisRoute, {
        signal,
        params: { projectId },
        query: {
          'filter[waitingOn]': view.view === undefined ? 'me' : undefined,
          'filter[overdue]': view.view === 'late' ? 'true' : undefined,
          'filter[state]': view.state,
          cursor: pageParam,
        },
      });
      if (!('page' in data)) throw unexpectedAnswer(listRfisRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRfi(scope: ProjectScope, projectId: string, rfiId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...rfisKey(scope, projectId), rfiId],
    queryFn: async ({ signal }): Promise<RfiDetail> => {
      const { data, status } = await client.call(getRfiRoute, {
        signal,
        params: { projectId, rfiId },
      });
      if (!('entries' in data)) throw unexpectedAnswer(getRfiRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRfiParties(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...rfisKey(scope, projectId), 'parties'],
    queryFn: async ({ signal }): Promise<RfiParties> => {
      const { data, status } = await client.call(listRfiPartiesRoute, {
        signal,
        params: { projectId },
      });
      if (!('addressees' in data)) {
        throw unexpectedAnswer(listRfiPartiesRoute.operationId, status);
      }
      return data;
    },
  });
}

/** Whatever a change answers, the register and the record are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: rfisKey(scope, projectId) });
}

/** A new request, or a change to a draft. */
export function useSaveRfi(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly rfi: undefined; readonly body: CreateRfiRequest }
        | { readonly rfi: RfiDetail; readonly body: UpdateRfiRequest },
    ): Promise<RfiDetail> => {
      const { data, status } = save.rfi
        ? await client.call(updateRfiRoute, {
            params: { projectId, rfiId: save.rfi.id },
            body: save.body,
            ifMatch: save.rfi.rowVersion,
          })
        : await client.call(createRfiRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      if (!('entries' in data)) throw unexpectedAnswer(createRfiRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  issue: issueRfiRoute,
  requestClarification: requestRfiClarificationRoute,
  reply: replyRfiRoute,
  answer: answerRfiRoute,
  close: closeRfiRoute,
  void: voidRfiRoute,
  reopen: reopenRfiRoute,
  redirect: redirectRfiRoute,
} as const;
export type RfiCommand = Exclude<RfiAction, 'edit'>;

export function useRfiCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      rfi,
      body = {},
    }: {
      readonly command: RfiCommand;
      readonly rfi: Pick<RfiDetail, 'id' | 'rowVersion'>;
      readonly body?: object;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, rfiId: rfi.id },
        body,
        ifMatch: rfi.rowVersion,
        idempotencyKey: keyFor([command, rfi.id, rfi.rowVersion, body]),
      });
    },
    onSettled: refresh,
  });
}

/** Opens, or finds again, the place for the files of the answer being prepared. */
export function useAnswerFiles(projectId: string, rfiId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async () => {
      const { data, status } = await client.call(openRfiAnswerFilesRoute, {
        params: { projectId, rfiId },
      });
      if (!('id' in data)) throw unexpectedAnswer(openRfiAnswerFilesRoute.operationId, status);
      return data;
    },
  });
}

/** Takes a file off the answer being prepared, then reads the files again. */
export function useRemoveAnswerFile(scope: ProjectScope, projectId: string, rfiId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (attachmentId: string) => {
      await client.call(removeRfiAnswerFileRoute, {
        params: { projectId, rfiId, attachmentId },
      });
    },
    onSettled: refresh,
  });
}
