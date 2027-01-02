import {
  cancelDeliveryRoute,
  createDeliveryRoute,
  type CreateDeliveryRequest,
  type Delivery,
  type DeliveryChoices,
  type DeliveryList,
  disposeDeliveryLineRoute,
  type DisposeLineRequest,
  getInspectionChoicesForLineRoute,
  type InspectionChoiceList,
  linkLineInspectionRoute,
  nameLineMaterialRoute,
  getDeliveryChoicesRoute,
  getDeliveryRoute,
  listDeliveriesRoute,
  putDeliveryRoute,
  type PutDeliveryRequest,
  receiveDeliveryRoute,
  type ReceiveDeliveryRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

export const deliveriesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'deliveries'] as const;

/** What the register is narrowed to: one status, or the expected ones whose day has passed. */
export type RegisterFilter = 'all' | 'expected' | 'late' | 'received' | 'cancelled';

const queryOf = (filter: RegisterFilter) => {
  if (filter === 'all') return {};
  return filter === 'late' ? { late: 'true' as const } : { status: filter };
};

export function useDeliveryList(scope: ProjectScope, projectId: string, filter: RegisterFilter) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...deliveriesKey(scope, projectId), 'list', filter],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<DeliveryList> => {
      const answer = await client.call(listDeliveriesRoute, {
        signal,
        params: { projectId },
        query: { ...queryOf(filter), cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(listDeliveriesRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDeliveryChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...deliveriesKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<DeliveryChoices> => {
      const answer = await client.call(getDeliveryChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('mayCreate' in answer.data)) {
        throw unexpectedAnswer(getDeliveryChoicesRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
}

export function useDelivery(scope: ProjectScope, projectId: string, deliveryId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...deliveriesKey(scope, projectId), 'one', deliveryId],
    queryFn: async ({ signal }): Promise<Delivery> => {
      const answer = await client.call(getDeliveryRoute, {
        signal,
        params: { projectId, deliveryId },
      });
      if (!('lines' in answer.data)) {
        throw unexpectedAnswer(getDeliveryRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCreateDelivery(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateDeliveryRequest): Promise<string> => {
      const answer = await client.call(createDeliveryRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor([body]),
      });
      if (!('id' in answer.data)) {
        throw unexpectedAnswer(createDeliveryRoute.operationId, answer.status);
      }
      return answer.data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: deliveriesKey(scope, projectId) }),
  });
}

/** A change to one delivery, at the version the person saw. */
export type Command =
  | { readonly kind: 'edit'; readonly body: PutDeliveryRequest }
  | { readonly kind: 'receive'; readonly body: ReceiveDeliveryRequest }
  | { readonly kind: 'cancel'; readonly reason: string }
  | { readonly kind: 'name'; readonly lineId: string; readonly materialSubmittalId: string }
  | { readonly kind: 'link'; readonly lineId: string; readonly inspectionId: string }
  | { readonly kind: 'dispose'; readonly lineId: string; readonly body: DisposeLineRequest };

export function useDeliveryCommand(scope: ProjectScope, projectId: string, deliveryId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      command,
      rowVersion,
    }: {
      readonly command: Command;
      readonly rowVersion: number;
    }): Promise<void> => {
      const versioned = { params: { projectId, deliveryId }, ifMatch: rowVersion };
      switch (command.kind) {
        case 'edit':
          await client.call(putDeliveryRoute, { ...versioned, body: command.body });
          return;
        case 'receive':
          await client.call(receiveDeliveryRoute, { ...versioned, body: command.body });
          return;
        case 'cancel':
          await client.call(cancelDeliveryRoute, {
            ...versioned,
            body: { reason: command.reason },
          });
          return;
        case 'name':
          await client.call(nameLineMaterialRoute, {
            ...versioned,
            params: { ...versioned.params, lineId: command.lineId },
            body: { materialSubmittalId: command.materialSubmittalId },
          });
          return;
        case 'link':
          await client.call(linkLineInspectionRoute, {
            ...versioned,
            params: { ...versioned.params, lineId: command.lineId },
            body: { inspectionId: command.inspectionId },
          });
          return;
        case 'dispose':
          await client.call(disposeDeliveryLineRoute, {
            ...versioned,
            params: { ...versioned.params, lineId: command.lineId },
            body: command.body,
          });
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: deliveriesKey(scope, projectId) }),
  });
}

export function useInspectionChoices(
  scope: ProjectScope,
  projectId: string,
  deliveryId: string,
  lineId: string,
) {
  const client = useApiClient();
  return useQuery({
    // Outside the deliveries' key: saving a link must not ask again for a line that now has one.
    queryKey: [
      ...projectQueryKeys.detail(scope, projectId),
      'line-inspections',
      deliveryId,
      lineId,
    ],
    // Each opening of the dialog asks anew.
    gcTime: 0,
    queryFn: async ({ signal }): Promise<InspectionChoiceList> => {
      const answer = await client.call(getInspectionChoicesForLineRoute, {
        signal,
        params: { projectId, deliveryId, lineId },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(getInspectionChoicesForLineRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
}
