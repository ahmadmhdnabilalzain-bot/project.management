import {
  editBlockerRoute,
  getBlockerDirectoryRoute,
  getBlockerRoute,
  listBlockersRoute,
  raiseBlockerRoute,
  acknowledgeBlockerRoute,
  cancelBlockerRoute,
  confirmBlockerRoute,
  escalateBlockerRoute,
  reassignBlockerRoute,
  redateBlockerRoute,
  reopenBlockerRoute,
  resolveBlockerRoute,
  type BlockerDetail,
  type BlockerDirectory,
  type BlockerListResponse,
  type BlockerStep,
  type EditBlockerRequest,
  type RaiseBlockerRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../submittals/operation-key';
import { listQuery, type RegisterView } from './register-view';

const PAGE = '50';

/** Under the project's key, so it is dropped with the project's own answers. */
export const blockersKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'blockers'] as const;

export function useBlockerRegister(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...blockersKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<BlockerListResponse> => {
      const { data, status } = await client.call(listBlockersRoute, {
        signal,
        params: { projectId },
        query: { ...listQuery(view), limit: PAGE, cursor: pageParam },
      });
      if (!('items' in data)) throw unexpectedAnswer(listBlockersRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDirectory(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...blockersKey(scope, projectId), 'directory'],
    queryFn: async ({ signal }): Promise<BlockerDirectory> => {
      const { data, status } = await client.call(getBlockerDirectoryRoute, {
        signal,
        params: { projectId },
      });
      if (!('companies' in data)) {
        throw unexpectedAnswer(getBlockerDirectoryRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useBlocker(scope: ProjectScope, projectId: string, blockerId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...blockersKey(scope, projectId), 'record', blockerId],
    queryFn: async ({ signal }): Promise<BlockerDetail> => {
      const { data, status } = await client.call(getBlockerRoute, {
        signal,
        params: { projectId, blockerId },
      });
      if (!('history' in data)) throw unexpectedAnswer(getBlockerRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * Whatever a change answers, everything is read again: after a refusal because someone else moved
 * it, the person has to see what they did.
 */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: blockersKey(scope, projectId) });
}

export function useRaise(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: Omit<RaiseBlockerRequest, 'clientId'>): Promise<string> => {
      // The same content sends the same id, so a lost answer raises nothing twice.
      const { data, status } = await client.call(raiseBlockerRoute, {
        params: { projectId },
        body: { ...body, clientId: keyFor(['raise', body]) },
      });
      if (!('blockerId' in data)) throw unexpectedAnswer(raiseBlockerRoute.operationId, status);
      return data.blockerId;
    },
    onSettled: refresh,
  });
}

export function useEdit(scope: ProjectScope, projectId: string, blockerId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: EditBlockerRequest;
      /** The version of the record the person was looking at. */
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(editBlockerRoute, {
        params: { projectId, blockerId },
        body,
        ifMatch: rowVersion,
      });
    },
    onSettled: refresh,
  });
}

const STEP_ROUTES = {
  acknowledge: acknowledgeBlockerRoute,
  resolve: resolveBlockerRoute,
  confirm: confirmBlockerRoute,
  reopen: reopenBlockerRoute,
  escalate: escalateBlockerRoute,
  redate: redateBlockerRoute,
  cancel: cancelBlockerRoute,
  reassign: reassignBlockerRoute,
} as const;

export interface StepCommand {
  readonly step: BlockerStep;
  readonly body: Readonly<Record<string, string>>;
  readonly rowVersion: number;
}

export function useStep(scope: ProjectScope, projectId: string, blockerId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ step, body, rowVersion }: StepCommand): Promise<void> => {
      await client.call(STEP_ROUTES[step], {
        params: { projectId, blockerId },
        body,
        ifMatch: rowVersion,
        idempotencyKey: keyFor([step, blockerId, rowVersion, body]),
      });
    },
    onSettled: refresh,
  });
}
