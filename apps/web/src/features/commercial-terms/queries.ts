import {
  closeContractNoticeRoute,
  createContractEventRoute,
  createContractMoneyTermRoute,
  createContractNoticeRoute,
  createContractTermRoute,
  createMobilisationItemRoute,
  getContractNoticeRoute,
  getContractRoute,
  listContractEventsRoute,
  listContractMoneyTermsRoute,
  listContractNoticesRoute,
  listContractTermsRoute,
  listMobilisationItemsRoute,
  updateMobilisationItemRoute,
  type CloseNotice,
  type Contract,
  type ContractEventList,
  type CreateContractEvent,
  type CreateMobilisationItem,
  type CreateMoneyTerm,
  type CreateNotice,
  type CreateTerm,
  type MobilisationList,
  type MoneyTermList,
  type NoticeDetail,
  type NoticeList,
  type TermList,
  type UpdateMobilisationItem,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const termsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'commercial-terms'] as const;

export function useNotices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'notices'],
    queryFn: async ({ signal }): Promise<NoticeList> => {
      const { data, status } = await client.call(listContractNoticesRoute, {
        signal,
        params: { projectId },
      });
      if (!('contractChoices' in data)) {
        throw unexpectedAnswer(listContractNoticesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useNotice(scope: ProjectScope, projectId: string, noticeId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'notices', noticeId],
    queryFn: async ({ signal }): Promise<NoticeDetail> => {
      const { data, status } = await client.call(getContractNoticeRoute, {
        signal,
        params: { projectId, noticeId },
      });
      if (!('servedBy' in data)) {
        throw unexpectedAnswer(getContractNoticeRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The contract's own reference, for the heading of its terms. */
export function useContractHeader(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'contract', contractId],
    queryFn: async ({ signal }): Promise<Contract> => {
      const { data, status } = await client.call(getContractRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('reference' in data)) throw unexpectedAnswer(getContractRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useTerms(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'terms', contractId],
    queryFn: async ({ signal }): Promise<TermList> => {
      const { data, status } = await client.call(listContractTermsRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('showsMoney' in data)) {
        throw unexpectedAnswer(listContractTermsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Asked only for the money side, and kept no longer than the visit: each reading is audited. */
export function useMoneyTerms(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'money-terms', contractId],
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<MoneyTermList> => {
      const { data, status } = await client.call(listContractMoneyTermsRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(listContractMoneyTermsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useContractEvents(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'events', contractId],
    queryFn: async ({ signal }): Promise<ContractEventList> => {
      const { data, status } = await client.call(listContractEventsRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('canAdd' in data)) {
        throw unexpectedAnswer(listContractEventsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useMobilisation(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...termsKey(scope, projectId), 'mobilisation', contractId],
    queryFn: async ({ signal }): Promise<MobilisationList> => {
      const { data, status } = await client.call(listMobilisationItemsRoute, {
        signal,
        params: { projectId, contractId },
      });
      if (!('canEdit' in data)) {
        throw unexpectedAnswer(listMobilisationItemsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the feature's answers are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: termsKey(scope, projectId) });
}

export function useServeNotice(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateNotice): Promise<NoticeDetail> => {
      const { data, status } = await client.call(createContractNoticeRoute, {
        params: { projectId },
        idempotencyKey: keyFor(['notice', body]),
        body,
      });
      if (!('servedBy' in data)) {
        throw unexpectedAnswer(createContractNoticeRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export function useCloseNotice(scope: ProjectScope, projectId: string, noticeId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: CloseNotice; ifMatch: number }) => {
      await client.call(closeContractNoticeRoute, {
        params: { projectId, noticeId },
        idempotencyKey: keyFor(['close', noticeId, ifMatch, body]),
        ifMatch,
        body,
      });
    },
    onSettled: refresh,
  });
}

export function useMoveMobilisation(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (move: {
      readonly itemId: string;
      readonly ifMatch: number;
      readonly body: UpdateMobilisationItem;
    }) => {
      await client.call(updateMobilisationItemRoute, {
        params: { projectId, contractId, itemId: move.itemId },
        ifMatch: move.ifMatch,
        body: move.body,
      });
    },
    onSettled: refresh,
  });
}

/** A term, a rate, an event or a checklist item added to a contract. */
export type Addition =
  | { readonly kind: 'term'; readonly body: CreateTerm }
  | { readonly kind: 'money'; readonly body: CreateMoneyTerm }
  | { readonly kind: 'event'; readonly body: CreateContractEvent }
  | { readonly kind: 'mobilisation'; readonly body: CreateMobilisationItem };

export function useAddToContract(scope: ProjectScope, projectId: string, contractId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (addition: Addition) => {
      const sent = {
        params: { projectId, contractId },
        idempotencyKey: keyFor([contractId, addition]),
      };
      if (addition.kind === 'term') {
        await client.call(createContractTermRoute, { ...sent, body: addition.body });
      } else if (addition.kind === 'money') {
        await client.call(createContractMoneyTermRoute, { ...sent, body: addition.body });
      } else if (addition.kind === 'event') {
        await client.call(createContractEventRoute, { ...sent, body: addition.body });
      } else {
        await client.call(createMobilisationItemRoute, { ...sent, body: addition.body });
      }
    },
    onSettled: refresh,
  });
}
