import {
  addContractPartyRoute,
  appendContractDateRoute,
  CONTRACT_PAGE_MAX,
  createContractRoute,
  getContractDatesRoute,
  getContractRoute,
  getContractValueRoute,
  listContractPartiesRoute,
  listContractPartyChoicesRoute,
  listContractsRoute,
  putContractValueRoute,
  removeContractPartyRoute,
  updateContractRoute,
  type AppendContractDate,
  type Contract,
  type ContractDatesView,
  type ContractList,
  type ContractParty,
  type ContractPartyChoice,
  type ContractPartyView,
  type ContractValueInput,
  type ContractValueView,
  type CreateContract,
  type UpdateContract,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../submittals/operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const contractsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'contracts'] as const;

/**
 * The whole register, page after page: a project has tens of contracts, and the tree, the search
 * and the names of parent contracts need them all.
 */
export function useContractRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...contractsKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<ContractList> => {
      const { data, status } = await client.call(listContractsRoute, {
        signal,
        params: { projectId },
        query: { limit: String(CONTRACT_PAGE_MAX), cursor: pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listContractsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = query;
  const hasMore = hasNextPage && !isFetchNextPageError;
  useEffect(() => {
    if (hasMore && !isFetchingNextPage) void fetchNextPage();
  }, [hasMore, isFetchingNextPage, fetchNextPage]);
  const data = unlessRefused(query.data, query.error);
  return {
    contracts: data?.pages.flatMap((page) => page.items),
    isPending: query.isPending || hasMore,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useContract(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...contractsKey(scope, projectId), contractId, 'header'],
    queryFn: async ({ signal }): Promise<Contract> => {
      const { data, status } = await client.call(getContractRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('rowVersion' in data && 'kind' in data)) {
        throw unexpectedAnswer(getContractRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useContractParties(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...contractsKey(scope, projectId), contractId, 'parties'],
    queryFn: async ({ signal }): Promise<readonly ContractPartyView[]> => {
      const { data, status } = await client.call(listContractPartiesRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listContractPartiesRoute.operationId, status);
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Every read of an amount is audited: it is asked once per visit and kept no longer than that. */
export function useContractValue(
  scope: ProjectScope,
  projectId: string,
  contractId: string,
  isAsked: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...contractsKey(scope, projectId), contractId, 'value'],
    enabled: isAsked,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<ContractValueView> => {
      const { data, status } = await client.call(getContractValueRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('currency' in data)) {
        throw unexpectedAnswer(getContractValueRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useContractDates(
  scope: ProjectScope,
  projectId: string,
  contractId: string,
  isAsked: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...contractsKey(scope, projectId), contractId, 'dates'],
    enabled: isAsked,
    queryFn: async ({ signal }): Promise<ContractDatesView> => {
      const { data, status } = await client.call(getContractDatesRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('adjustments' in data)) {
        throw unexpectedAnswer(getContractDatesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function usePartyChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...contractsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<readonly ContractPartyChoice[]> => {
      const { data, status } = await client.call(listContractPartyChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(listContractPartyChoicesRoute.operationId, status);
      }
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * Whatever a change answers, the contracts are read again: after a refusal because someone else
 * changed one, the person has to see what they changed.
 */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: contractsKey(scope, projectId) });
}

export function useCreateContract(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateContract): Promise<Contract> => {
      const { data, status } = await client.call(createContractRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
      if (!('rowVersion' in data && 'kind' in data)) {
        throw unexpectedAnswer(createContractRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export function useUpdateContract(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: UpdateContract; ifMatch: number }) => {
      await client.call(updateContractRoute, {
        params: { projectId, contractId },
        body,
        ifMatch,
      });
    },
    onSettled: refresh,
  });
}

export function useAddParty(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: ContractParty) => {
      await client.call(addContractPartyRoute, {
        params: { projectId, contractId },
        body,
        idempotencyKey: keyFor(['party', contractId, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useRemoveParty(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ party, ifMatch }: { party: ContractParty; ifMatch: number }) => {
      await client.call(removeContractPartyRoute, {
        params: { projectId, contractId, participantId: party.participantId, role: party.role },
        ifMatch,
      });
    },
    onSettled: refresh,
  });
}

export function useSetValue(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: ContractValueInput; ifMatch?: number }) => {
      await client.call(putContractValueRoute, {
        params: { projectId, contractId },
        body,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
    onSettled: refresh,
  });
}

export function useAppendDate(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: AppendContractDate; ifMatch: number }) => {
      await client.call(appendContractDateRoute, {
        params: { projectId, contractId },
        body,
        ifMatch,
        idempotencyKey: keyFor(['date', contractId, ifMatch, body]),
      });
    },
    onSettled: refresh,
  });
}
