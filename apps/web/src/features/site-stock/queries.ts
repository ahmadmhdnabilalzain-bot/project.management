import {
  adjustStockRoute,
  type AdjustStockRequest,
  getDeliveryChoicesRoute,
  getStockLedgerRoute,
  type InspectionNode,
  issueStockRoute,
  type IssueStockRequest,
  listStockRoute,
  type StockBalanceList,
  type StockLedger,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const stockKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'site-stock'] as const;

export function useStockList(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...stockKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<StockBalanceList> => {
      const answer = await client.call(listStockRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(listStockRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useStockLedger(scope: ProjectScope, projectId: string, balanceId: string) {
  const client = useApiClient();
  return useInfiniteQuery({
    queryKey: [...stockKey(scope, projectId), 'ledger', balanceId],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<StockLedger> => {
      const answer = await client.call(getStockLedgerRoute, {
        signal,
        params: { projectId, balanceId },
        query: { cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(getStockLedgerRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** The work packages goods may go to. The delivery form's choices hold them. */
export function useWorkPackages(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...stockKey(scope, projectId), 'work-packages'],
    queryFn: async ({ signal }): Promise<readonly InspectionNode[]> => {
      const answer = await client.call(getDeliveryChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('workPackages' in answer.data)) {
        throw unexpectedAnswer(getDeliveryChoicesRoute.operationId, answer.status);
      }
      return answer.data.workPackages;
    },
  });
}

export type Movement =
  | { readonly kind: 'issue'; readonly body: IssueStockRequest }
  | { readonly kind: 'adjust'; readonly body: AdjustStockRequest };

export function useMovement(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      balanceId,
      attempt,
      movement,
    }: {
      readonly balanceId: string;
      /** One per opened dialog: the same goods issued again later are a new movement. */
      readonly attempt: string;
      readonly movement: Movement;
    }): Promise<void> => {
      const sent = {
        params: { projectId, balanceId },
        idempotencyKey: keyFor([attempt, movement]),
      };
      if (movement.kind === 'issue') {
        await client.call(issueStockRoute, { ...sent, body: movement.body });
      } else {
        await client.call(adjustStockRoute, { ...sent, body: movement.body });
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: stockKey(scope, projectId) }),
  });
}
