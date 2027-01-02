import {
  createSubmissionPlanItemRoute,
  type CreateSubmissionPlanItem,
  getSubmissionPlanChoicesRoute,
  importSubmissionPlanRoute,
  listSubmissionPlanRoute,
  listSubmittalsRoute,
  saveSubmissionPlanItemRoute,
  type SaveSubmissionPlanItem,
  type SubmissionPlan,
  type SubmissionPlanChoices,
  type SubmissionPlanImport,
  type SubmissionPlanItem,
  type SubmittalKind,
  type SubmittalListResponse,
  withdrawSubmissionPlanItemRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const planKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'submission-plan'] as const;

export function useSubmissionPlan(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...planKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<SubmissionPlan> => {
      const { data, status } = await client.call(listSubmissionPlanRoute, {
        signal,
        params: { projectId },
      });
      if (!('mayAdd' in data)) throw unexpectedAnswer(listSubmissionPlanRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The systems and subcontractors a row may name. */
export function usePlanChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...planKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<SubmissionPlanChoices> => {
      const { data, status } = await client.call(getSubmissionPlanChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('systems' in data)) {
        throw unexpectedAnswer(getSubmissionPlanChoicesRoute.operationId, status);
      }
      return data;
    },
  });
}

/** The newest submittals of one kind, to link the one that carries a row out. */
export function useSubmittalsOfKind(scope: ProjectScope, projectId: string, kind: SubmittalKind) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...planKey(scope, projectId), 'submittals', kind],
    queryFn: async ({ signal }): Promise<SubmittalListResponse> => {
      const { data, status } = await client.call(listSubmittalsRoute, {
        signal,
        params: { projectId },
        query: { 'filter[kind]': kind, limit: '100' },
      });
      if (!('page' in data)) throw unexpectedAnswer(listSubmittalsRoute.operationId, status);
      return data;
    },
  });
}

/** Whatever a change answers, the schedule is read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: planKey(scope, projectId) });
}

export function useSaveItem(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly item: undefined; readonly body: CreateSubmissionPlanItem }
        | { readonly item: SubmissionPlanItem; readonly body: SaveSubmissionPlanItem },
    ): Promise<void> => {
      if (save.item) {
        await client.call(saveSubmissionPlanItemRoute, {
          params: { projectId, itemId: save.item.id },
          body: save.body,
          ifMatch: save.item.rowVersion,
        });
        return;
      }
      await client.call(createSubmissionPlanItemRoute, {
        params: { projectId },
        body: save.body,
        idempotencyKey: keyFor(['create', save.body]),
      });
    },
    onSettled: refresh,
  });
}

export function useWithdrawItem(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (item: SubmissionPlanItem): Promise<void> => {
      await client.call(withdrawSubmissionPlanItemRoute, {
        params: { projectId, itemId: item.id },
        ifMatch: item.rowVersion,
        idempotencyKey: keyFor(['withdraw', item.id, item.rowVersion]),
      });
    },
    onSettled: refresh,
  });
}

export function useImportPlan(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (csv: string): Promise<SubmissionPlanImport> => {
      const body = { csv };
      const { data, status } = await client.call(importSubmissionPlanRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['import', body]),
      });
      if (!('added' in data)) throw unexpectedAnswer(importSubmissionPlanRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}
