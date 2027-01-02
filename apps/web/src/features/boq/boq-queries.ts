import {
  createBoqBillRoute,
  createBoqItemRoute,
  deleteBoqItemRoute,
  getBoqBillRoute,
  importBoqItemsRoute,
  importBoqPricesRoute,
  listBoqBillsRoute,
  listBoqItemsRoute,
  listBoqPricesRoute,
  putBoqItemPriceRoute,
  updateBoqItemRoute,
  type BoqBillDetail,
  type BoqBillList,
  type BoqImportResult,
  type BoqItem,
  type BoqItemInput,
  type BoqItemList,
  type BoqPriceImportResult,
  type BoqPriceInput,
  type BoqPriceList,
  type CreateBoqBill,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
export const boqKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'boq'] as const;

export function useBills(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<BoqBillList> => {
      const { data, status } = await client.call(listBoqBillsRoute, {
        signal,
        params: { projectId },
      });
      if (!('canCreate' in data)) throw unexpectedAnswer(listBoqBillsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useBill(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'header'],
    queryFn: async ({ signal }): Promise<BoqBillDetail> => {
      const { data, status } = await client.call(getBoqBillRoute, {
        signal,
        params: { projectId, billId },
      });
      if (!('sections' in data)) throw unexpectedAnswer(getBoqBillRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The whole bill, page after page: its sections and totals need every item. */
export function useBillItems(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'items'],
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }): Promise<BoqItemList> => {
      const { data, status } = await client.call(listBoqItemsRoute, {
        signal,
        params: { projectId, billId },
        query: { after: String(pageParam) },
      });
      if (!('nextAfter' in data)) throw unexpectedAnswer(listBoqItemsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextAfter ?? undefined,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = query;
  const hasMore = hasNextPage && !isFetchNextPageError;
  useEffect(() => {
    if (hasMore && !isFetchingNextPage) void fetchNextPage();
  }, [hasMore, isFetchingNextPage, fetchNextPage]);
  const data = unlessRefused(query.data, query.error);
  return {
    items: data?.pages.flatMap((page) => page.items),
    isPending: query.isPending || hasMore,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Asked only of a caller who may read prices, and kept no longer than the visit. */
export function useBillPrices(
  scope: ProjectScope,
  projectId: string,
  billId: string,
  isAsked: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'prices'],
    enabled: isAsked,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<BoqPriceList> => {
      const { data, status } = await client.call(listBoqPricesRoute, {
        signal,
        params: { projectId, billId },
      });
      if (!('totalMinor' in data)) {
        throw unexpectedAnswer(listBoqPricesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the bill is read again, so a refusal shows what is there now. */
export function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: boqKey(scope, projectId) });
}

export function useCreateBill(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateBoqBill): Promise<BoqBillDetail> => {
      const { data, status } = await client.call(createBoqBillRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['bill', body]),
      });
      if (!('sections' in data)) throw unexpectedAnswer(createBoqBillRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export function useSaveItem(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ body, item }: { body: BoqItemInput; item?: BoqItem }) => {
      if (item === undefined) {
        await client.call(createBoqItemRoute, {
          params: { projectId, billId },
          body,
          idempotencyKey: keyFor(['item', billId, body]),
        });
        return;
      }
      await client.call(updateBoqItemRoute, {
        params: { projectId, billId, itemId: item.id },
        body,
        ifMatch: item.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

export function useRemoveItem(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (item: BoqItem) => {
      await client.call(deleteBoqItemRoute, {
        params: { projectId, billId, itemId: item.id },
        ifMatch: item.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

export function useSavePrice(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      itemId,
      body,
      ifMatch,
    }: {
      itemId: string;
      body: BoqPriceInput;
      ifMatch?: number;
    }) => {
      await client.call(putBoqItemPriceRoute, {
        params: { projectId, billId, itemId },
        body,
        ...(ifMatch === undefined ? {} : { ifMatch }),
      });
    },
    onSettled: refresh,
  });
}

export function useImportItems(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (contentBase64: string): Promise<BoqImportResult> => {
      const { data, status } = await client.call(importBoqItemsRoute, {
        params: { projectId, billId },
        body: { contentBase64 },
      });
      if (!('itemCount' in data)) {
        throw unexpectedAnswer(importBoqItemsRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export function useImportPrices(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (contentBase64: string): Promise<BoqPriceImportResult> => {
      const { data, status } = await client.call(importBoqPricesRoute, {
        params: { projectId, billId },
        body: { contentBase64 },
      });
      if (!('priced' in data)) {
        throw unexpectedAnswer(importBoqPricesRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}
