import {
  addSubcontractTermsRoute,
  answerBackChargeRoute,
  changeBackChargeRoute,
  getBackChargeRoute,
  getSubcontractRoute,
  listSubcontractsRoute,
  notifyBackChargeRoute,
  raiseBackChargeRoute,
  withdrawBackChargeRoute,
  type AnswerBackCharge,
  type BackChargeDetail,
  type NotifyBackCharge,
  type RaiseBackCharge,
  type SubcontractDetail,
  type SubcontractList,
  type SubcontractTermsInput,
  type WithdrawBackCharge,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const rootKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'subcontracts'] as const;

export function useSubcontracts(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...rootKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<SubcontractList> => {
      const { data, status } = await client.call(listSubcontractsRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listSubcontractsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSubcontract(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...rootKey(scope, projectId), 'subcontract', contractId],
    queryFn: async ({ signal }): Promise<SubcontractDetail> => {
      const { data, status } = await client.call(getSubcontractRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('terms' in data)) throw unexpectedAnswer(getSubcontractRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useBackCharge(scope: ProjectScope, projectId: string, backChargeId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...rootKey(scope, projectId), 'charge', backChargeId],
    queryFn: async ({ signal }): Promise<BackChargeDetail> => {
      const { data, status } = await client.call(getBackChargeRoute, {
        signal,
        params: { projectId, backChargeId },
      });
      if (!('ref' in data)) throw unexpectedAnswer(getBackChargeRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the feature is read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: rootKey(scope, projectId) });
}

export function useAddTerms(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: SubcontractTermsInput) => {
      await client.call(addSubcontractTermsRoute, {
        params: { projectId, contractId },
        idempotencyKey: keyFor(['terms', contractId, body]),
        body,
      });
    },
    onSettled: refresh,
  });
}

export function useRaiseBackCharge(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: RaiseBackCharge): Promise<string> => {
      const { data, status } = await client.call(raiseBackChargeRoute, {
        params: { projectId, contractId },
        idempotencyKey: keyFor(['raise', contractId, body]),
        body,
      });
      if (!('ref' in data)) throw unexpectedAnswer(raiseBackChargeRoute.operationId, status);
      return data.id;
    },
    onSettled: refresh,
  });
}

export type ChargeChange =
  | { readonly kind: 'change'; readonly body: RaiseBackCharge }
  | { readonly kind: 'notify'; readonly body: NotifyBackCharge }
  | { readonly kind: 'answer'; readonly body: AnswerBackCharge }
  | { readonly kind: 'withdraw'; readonly body: WithdrawBackCharge };

/** One step of a back-charge at the version the form started from. */
export function useChangeBackCharge(scope: ProjectScope, projectId: string, backChargeId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ change, ifMatch }: { change: ChargeChange; ifMatch: number }) => {
      const sent = {
        ifMatch,
        idempotencyKey: keyFor([backChargeId, ifMatch, change]),
        params: { projectId, backChargeId },
      };
      switch (change.kind) {
        case 'change':
          await client.call(changeBackChargeRoute, { ...sent, body: change.body });
          return;
        case 'notify':
          await client.call(notifyBackChargeRoute, { ...sent, body: change.body });
          return;
        case 'answer':
          await client.call(answerBackChargeRoute, { ...sent, body: change.body });
          return;
        case 'withdraw':
          await client.call(withdrawBackChargeRoute, { ...sent, body: change.body });
      }
    },
    onSettled: refresh,
  });
}
