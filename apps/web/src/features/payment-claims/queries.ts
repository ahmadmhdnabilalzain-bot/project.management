import {
  changePaymentClaimDueRoute,
  createPaymentClaimRoute,
  getPaymentClaimAmountRoute,
  getPaymentClaimRoute,
  listContractsRoute,
  listPaymentClaimsRoute,
  putPaymentClaimAmountRoute,
  takePaymentClaimStepRoute,
  CONTRACT_PAGE_MAX,
  type ChangePaymentClaimDue,
  type ContractList,
  type CreatePaymentClaim,
  type PaymentClaimActionInput,
  type PaymentClaimAmount,
  type PaymentClaimAmountInput,
  type PaymentClaimDetail,
  type PaymentClaimList,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const claimsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'payment-claims'] as const;

export function useClaimRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...claimsKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<PaymentClaimList> => {
      const { data, status } = await client.call(listPaymentClaimsRoute, {
        signal,
        params: { projectId },
      });
      if (!('truncated' in data))
        throw unexpectedAnswer(listPaymentClaimsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useClaim(scope: ProjectScope, projectId: string, claimId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...claimsKey(scope, projectId), claimId, 'detail'],
    queryFn: async ({ signal }): Promise<PaymentClaimDetail> => {
      const { data, status } = await client.call(getPaymentClaimRoute, {
        signal,
        params: { projectId, claimId },
      });
      if (!('steps' in data)) throw unexpectedAnswer(getPaymentClaimRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Every read of an amount is audited: it is asked once per visit and kept no longer than that. */
export function useClaimAmount(
  scope: ProjectScope,
  projectId: string,
  claimId: string,
  isAsked: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...claimsKey(scope, projectId), claimId, 'amount'],
    enabled: isAsked,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<PaymentClaimAmount> => {
      const { data, status } = await client.call(getPaymentClaimAmountRoute, {
        signal,
        params: { projectId, claimId },
      });
      if (!('amountMinor' in data)) {
        throw unexpectedAnswer(getPaymentClaimAmountRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The main contracts a claim can be raised under. The server refuses any that are not the caller's. */
export function useMainContracts(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...claimsKey(scope, projectId), 'contracts'],
    queryFn: async ({ signal }): Promise<ContractList['items']> => {
      const { data, status } = await client.call(listContractsRoute, {
        signal,
        params: { projectId },
        query: { kind: 'main', limit: String(CONTRACT_PAGE_MAX) },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listContractsRoute.operationId, status);
      return data.items;
    },
  });
}

/**
 * Whatever a change answers, the claims are read again: after a refusal because someone else moved
 * one, the person has to see where it stands now.
 */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: claimsKey(scope, projectId) });
}

export function useCreateClaim(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreatePaymentClaim): Promise<PaymentClaimDetail> => {
      const { data, status } = await client.call(createPaymentClaimRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
      if (!('steps' in data)) throw unexpectedAnswer(createPaymentClaimRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export function useClaimStep(scope: ProjectScope, projectId: string, claimId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: PaymentClaimActionInput; ifMatch: number }) => {
      await client.call(takePaymentClaimStepRoute, {
        params: { projectId, claimId },
        body,
        ifMatch,
        idempotencyKey: keyFor(['step', claimId, ifMatch, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useChangeDue(scope: ProjectScope, projectId: string, claimId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: ChangePaymentClaimDue; ifMatch: number }) => {
      await client.call(changePaymentClaimDueRoute, {
        params: { projectId, claimId },
        body,
        ifMatch,
      });
    },
    onSettled: refresh,
  });
}

export function useSetAmount(scope: ProjectScope, projectId: string, claimId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: PaymentClaimAmountInput; ifMatch?: number }) => {
      await client.call(putPaymentClaimAmountRoute, {
        params: { projectId, claimId },
        body,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
    onSettled: refresh,
  });
}
