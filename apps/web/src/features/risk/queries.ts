import {
  closeRiskRoute,
  createRiskRoute,
  getRiskCostRoute,
  getRiskRoute,
  listRisksRoute,
  putRiskCostRoute,
  reopenRiskRoute,
  shareRiskRoute,
  updateRiskRoute,
  type CreateRisk,
  type RiskCost,
  type RiskCostInput,
  type RiskDetail,
  type RiskList,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const risksKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'risks'] as const;

export function useRiskRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...risksKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<RiskList> => {
      const { data, status } = await client.call(listRisksRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listRisksRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRisk(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...risksKey(scope, projectId), riskId, 'detail'],
    queryFn: async ({ signal }): Promise<RiskDetail> => {
      const { data, status } = await client.call(getRiskRoute, {
        signal,
        params: { projectId, riskId },
      });
      if (!('riskNo' in data)) throw unexpectedAnswer(getRiskRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Asked only by the owner's page, and kept no longer than the visit. */
export function useRiskCost(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...risksKey(scope, projectId), riskId, 'cost'],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<RiskCost> => {
      const { data, status } = await client.call(getRiskCostRoute, {
        signal,
        params: { projectId, riskId },
      });
      if (!('currency' in data)) throw unexpectedAnswer(getRiskCostRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the risks are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: risksKey(scope, projectId) });
}

export function useCreateRisk(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateRisk): Promise<RiskDetail> => {
      const { data, status } = await client.call(createRiskRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
      if (!('riskNo' in data)) throw unexpectedAnswer(createRiskRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export function useUpdateRisk(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: CreateRisk; ifMatch: number }) => {
      await client.call(updateRiskRoute, { params: { projectId, riskId }, body, ifMatch });
    },
    onSettled: refresh,
  });
}

export function useCloseRisk(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ note, ifMatch }: { note: string; ifMatch: number }) => {
      await client.call(closeRiskRoute, {
        params: { projectId, riskId },
        body: { note },
        ifMatch,
        idempotencyKey: keyFor(['close', riskId, ifMatch, note]),
      });
    },
    onSettled: refresh,
  });
}

export function useReopenRisk(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (ifMatch: number) => {
      await client.call(reopenRiskRoute, {
        params: { projectId, riskId },
        ifMatch,
        idempotencyKey: keyFor(['reopen', riskId, ifMatch]),
      });
    },
    onSettled: refresh,
  });
}

export function useShareRisk(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (organisationIds: string[]) => {
      await client.call(shareRiskRoute, {
        params: { projectId, riskId },
        body: { organisationIds },
      });
    },
    onSettled: refresh,
  });
}

export function useSetRiskCost(scope: ProjectScope, projectId: string, riskId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: RiskCostInput; ifMatch?: number }) => {
      await client.call(putRiskCostRoute, {
        params: { projectId, riskId },
        body,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
    onSettled: refresh,
  });
}
