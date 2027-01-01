import {
  assignSnagRoute,
  createSnagListRoute,
  createSnagRoute,
  decideWorkflowStepRoute,
  editSnagRoute,
  getSnagRoute,
  listSnagListsRoute,
  listSnagsRoute,
  snagBurndownRoute,
  snagChoicesRoute,
  type AssignSnagRequest,
  type CreateSnagListRequest,
  type CreateSnagRequest,
  type EditSnagRequest,
  type SnagBurndown,
  type SnagChoices,
  type SnagDetail,
  type SnagLists,
  type SnagPage,
  type SnagStatus,
  type WaiveSnagRequest,
  waiveSnagRoute,
  type StepDecisionBody,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

export const snagsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'snags'] as const;

export interface SnagFilter {
  readonly status?: SnagStatus | undefined;
  readonly snagListId?: string | undefined;
}

export function useSnagList(scope: ProjectScope, projectId: string, filter: SnagFilter) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...snagsKey(scope, projectId), 'list', filter],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<SnagPage> => {
      const { data, status } = await client.call(listSnagsRoute, {
        signal,
        params: { projectId },
        query: { ...filter, cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listSnagsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSnagRounds(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...snagsKey(scope, projectId), 'rounds'],
    queryFn: async ({ signal }): Promise<SnagLists> => {
      const { data, status } = await client.call(listSnagListsRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listSnagListsRoute.operationId, status);
      return data;
    },
  });
}

export function useSnagChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...snagsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<SnagChoices> => {
      const { data, status } = await client.call(snagChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('canLog' in data)) throw unexpectedAnswer(snagChoicesRoute.operationId, status);
      return data;
    },
  });
}

export function useBurndown(scope: ProjectScope, projectId: string, snagListId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...snagsKey(scope, projectId), 'burndown', snagListId],
    queryFn: async ({ signal }): Promise<SnagBurndown> => {
      const { data, status } = await client.call(snagBurndownRoute, {
        signal,
        params: { projectId, snagListId },
      });
      if (!('days' in data)) throw unexpectedAnswer(snagBurndownRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSnag(scope: ProjectScope, projectId: string, snagId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...snagsKey(scope, projectId), 'one', snagId],
    queryFn: async ({ signal }): Promise<SnagDetail> => {
      const { data, status } = await client.call(getSnagRoute, {
        signal,
        params: { projectId, snagId },
      });
      if (!('history' in data)) throw unexpectedAnswer(getSnagRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** A change to one snag, at the version the person saw. */
export type SnagCommand =
  | { readonly kind: 'edit'; readonly body: EditSnagRequest }
  | { readonly kind: 'assign'; readonly body: AssignSnagRequest }
  | { readonly kind: 'waive'; readonly body: WaiveSnagRequest }
  | {
      readonly kind: 'decide';
      readonly step: { readonly stepId: string; readonly rowVersion: number };
      readonly body: StepDecisionBody;
    };

export function useSnagCommand(scope: ProjectScope, projectId: string, snagId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      rowVersion,
    }: {
      readonly command: SnagCommand;
      readonly rowVersion: number;
    }): Promise<void> => {
      const params = { projectId, snagId };
      switch (command.kind) {
        case 'edit':
          await client.call(editSnagRoute, { params, ifMatch: rowVersion, body: command.body });
          return;
        case 'assign':
          await client.call(assignSnagRoute, {
            params,
            ifMatch: rowVersion,
            body: command.body,
            idempotencyKey: keyFor([snagId, rowVersion, command]),
          });
          return;
        case 'waive':
          await client.call(waiveSnagRoute, {
            params,
            ifMatch: rowVersion,
            body: command.body,
            idempotencyKey: keyFor([snagId, rowVersion, command]),
          });
          return;
        case 'decide':
          await client.call(decideWorkflowStepRoute, {
            params: { projectId, stepId: command.step.stepId },
            ifMatch: command.step.rowVersion,
            body: command.body,
            idempotencyKey: keyFor([command.step, command.body]),
          });
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: snagsKey(scope, projectId) }),
  });
}

export function useCreateSnag(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateSnagRequest): Promise<string> => {
      const { data, status } = await client.call(createSnagRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor([body]),
      });
      if (!('id' in data)) throw unexpectedAnswer(createSnagRoute.operationId, status);
      return data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: snagsKey(scope, projectId) }),
  });
}

export function useCreateSnagRound(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateSnagListRequest): Promise<string> => {
      const { data, status } = await client.call(createSnagListRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor([body]),
      });
      if (!('id' in data)) throw unexpectedAnswer(createSnagListRoute.operationId, status);
      return data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: snagsKey(scope, projectId) }),
  });
}
