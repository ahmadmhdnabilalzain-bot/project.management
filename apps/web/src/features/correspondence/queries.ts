import {
  acknowledgeCorrespondenceRoute,
  closeCorrespondenceRoute,
  type CorrespondenceAction,
  type CorrespondenceDetail,
  type CorrespondenceListResponse,
  type CorrespondenceParties,
  createCorrespondenceRoute,
  type CreateCorrespondenceRequest,
  getCorrespondenceRoute,
  listCorrespondencePartiesRoute,
  listCorrespondenceRoute,
  removeCorrespondenceFileRoute,
  sendCorrespondenceRoute,
  stateCorrespondenceEffectRoute,
  updateCorrespondenceRoute,
  type UpdateCorrespondenceRequest,
  voidCorrespondenceRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import type { RegisterView } from './register-view';

/** Under the project's key, so it is dropped with the project's own answers. */
const correspondenceKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'correspondence'] as const;

export function useCorrespondenceLog(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...correspondenceKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<CorrespondenceListResponse> => {
      const { data, status } = await client.call(listCorrespondenceRoute, {
        signal,
        params: { projectId },
        query: {
          'filter[waitingOn]': view.view === undefined ? 'me' : undefined,
          'filter[late]': view.view === 'late' ? 'true' : undefined,
          'filter[kind]': view.kind,
          'filter[state]': view.state,
          'filter[effect]': view.effect,
          cursor: pageParam,
        },
      });
      if (!('page' in data)) {
        throw unexpectedAnswer(listCorrespondenceRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCorrespondence(
  scope: ProjectScope,
  projectId: string,
  correspondenceId: string,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...correspondenceKey(scope, projectId), correspondenceId],
    queryFn: async ({ signal }): Promise<CorrespondenceDetail> => {
      const { data, status } = await client.call(getCorrespondenceRoute, {
        signal,
        params: { projectId, correspondenceId },
      });
      if (!('body' in data)) throw unexpectedAnswer(getCorrespondenceRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCorrespondenceParties(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...correspondenceKey(scope, projectId), 'parties'],
    queryFn: async ({ signal }): Promise<CorrespondenceParties> => {
      const { data, status } = await client.call(listCorrespondencePartiesRoute, {
        signal,
        params: { projectId },
      });
      if (!('kinds' in data)) {
        throw unexpectedAnswer(listCorrespondencePartiesRoute.operationId, status);
      }
      return data;
    },
  });
}

/** Whatever a change answers, the log and the record are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: correspondenceKey(scope, projectId) });
}

/** A new record, or a change to a draft. */
export function useSaveCorrespondence(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly record: undefined; readonly body: CreateCorrespondenceRequest }
        | { readonly record: CorrespondenceDetail; readonly body: UpdateCorrespondenceRequest },
    ): Promise<CorrespondenceDetail> => {
      const { data, status } = save.record
        ? await client.call(updateCorrespondenceRoute, {
            params: { projectId, correspondenceId: save.record.id },
            body: save.body,
            ifMatch: save.record.rowVersion,
          })
        : await client.call(createCorrespondenceRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      if (!('body' in data)) {
        throw unexpectedAnswer(createCorrespondenceRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  send: sendCorrespondenceRoute,
  acknowledge: acknowledgeCorrespondenceRoute,
  stateEffect: stateCorrespondenceEffectRoute,
  close: closeCorrespondenceRoute,
  void: voidCorrespondenceRoute,
} as const;
/** `edit` and `reply` open the draft form; the rest are commands of their own. */
export type Command = Exclude<CorrespondenceAction, 'edit' | 'reply'>;

export function useCorrespondenceCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      record,
      body = {},
    }: {
      readonly command: Command;
      readonly record: Pick<CorrespondenceDetail, 'id' | 'rowVersion'>;
      readonly body?: object;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, correspondenceId: record.id },
        body,
        ifMatch: record.rowVersion,
        idempotencyKey: keyFor([command, record.id, record.rowVersion, body]),
      });
    },
    onSettled: refresh,
  });
}

/** Takes a file off a draft, then reads the files again. */
export function useRemoveFile(scope: ProjectScope, projectId: string, correspondenceId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (attachmentId: string) => {
      await client.call(removeCorrespondenceFileRoute, {
        params: { projectId, correspondenceId, attachmentId },
      });
    },
    // The list of files is kept under the key the submittal screens use for theirs.
    onSettled: () =>
      queries.invalidateQueries({
        queryKey: [...projectQueryKeys.detail(scope, projectId), 'submittals', 'files'],
      }),
  });
}
