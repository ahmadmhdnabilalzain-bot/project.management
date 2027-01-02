import {
  confirmEmergencyPlanRoute,
  createEmergencyEntryRoute,
  createEmergencyExternalRoute,
  type CreateEmergencyEntry,
  type EmergencyEntryBody,
  type EmergencyExternalBody,
  type EmergencyKind,
  type EmergencyPlanView,
  getEmergencyPlanRoute,
  getEmergencyPosterRoute,
  reorderEmergencyEntriesRoute,
  retireEmergencyEntryRoute,
  retireEmergencyExternalRoute,
  setUpEmergencyPlanRoute,
  updateEmergencyEntryRoute,
  updateEmergencyExternalRoute,
  updateEmergencyPlanRoute,
  type UpdateEmergencyPlan,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const planKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'emergency-plan'] as const;

export function useEmergencyPlan(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: planKey(scope, projectId),
    queryFn: async ({ signal }): Promise<EmergencyPlanView> => {
      const answer: RouteResult<typeof getEmergencyPlanRoute> = await client.call(
        getEmergencyPlanRoute,
        { signal, params: { projectId } },
      );
      // The client has already held the body against the route's schema for its status.
      if (answer.status !== 200) {
        throw unexpectedAnswer(getEmergencyPlanRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** What a person can ask of the tree. */
export type TreeChange =
  | { readonly kind: 'setUp' }
  | { readonly kind: 'confirm' }
  | { readonly kind: 'site'; readonly rowVersion: number; readonly body: UpdateEmergencyPlan }
  | { readonly kind: 'addLine'; readonly body: CreateEmergencyEntry }
  | {
      readonly kind: 'changeLine';
      readonly entryId: string;
      readonly rowVersion: number;
      readonly body: EmergencyEntryBody;
    }
  | { readonly kind: 'retireLine'; readonly entryId: string; readonly reason: string }
  | {
      readonly kind: 'reorder';
      readonly emergencyKind: EmergencyKind;
      readonly entryIds: string[];
    }
  | { readonly kind: 'addService'; readonly body: EmergencyExternalBody }
  | {
      readonly kind: 'changeService';
      readonly contactId: string;
      readonly rowVersion: number;
      readonly body: EmergencyExternalBody;
    }
  | { readonly kind: 'retireService'; readonly contactId: string; readonly reason: string };

type Client = ReturnType<typeof useApiClient>;

/** The one call a change stands for. A refusal is thrown by the client with its problem code. */
function send(client: Client, projectId: string, change: TreeChange, idempotencyKey: string) {
  const params = { projectId };
  switch (change.kind) {
    case 'setUp':
      return client.call(setUpEmergencyPlanRoute, { params, idempotencyKey });
    case 'confirm':
      return client.call(confirmEmergencyPlanRoute, { params, idempotencyKey });
    case 'site':
      return client.call(updateEmergencyPlanRoute, {
        params,
        body: change.body,
        ifMatch: change.rowVersion,
      });
    case 'addLine':
      return client.call(createEmergencyEntryRoute, { params, body: change.body, idempotencyKey });
    case 'changeLine':
      return client.call(updateEmergencyEntryRoute, {
        params: { projectId, entryId: change.entryId },
        body: change.body,
        ifMatch: change.rowVersion,
      });
    case 'retireLine':
      return client.call(retireEmergencyEntryRoute, {
        params: { projectId, entryId: change.entryId },
        body: { reason: change.reason },
        idempotencyKey,
      });
    case 'reorder':
      return client.call(reorderEmergencyEntriesRoute, {
        params,
        body: { emergencyKind: change.emergencyKind, entryIds: change.entryIds },
        idempotencyKey,
      });
    case 'addService':
      return client.call(createEmergencyExternalRoute, {
        params,
        body: change.body,
        idempotencyKey,
      });
    case 'changeService':
      return client.call(updateEmergencyExternalRoute, {
        params: { projectId, contactId: change.contactId },
        body: change.body,
        ifMatch: change.rowVersion,
      });
    case 'retireService':
      return client.call(retireEmergencyExternalRoute, {
        params: { projectId, contactId: change.contactId },
        body: { reason: change.reason },
        idempotencyKey,
      });
  }
}

/**
 * Confirm and reorder say nothing about what they were looking at, so the versions on the page go
 * into their key: after somebody else's change, asking again is a new operation, not a replay of
 * the answer from before it.
 */
function operation(projectId: string, change: TreeChange, seen: EmergencyPlanView | undefined) {
  if (change.kind !== 'confirm' && change.kind !== 'reorder') return [projectId, change];
  const version = ({ id, rowVersion }: { id: string; rowVersion: number }) => [id, rowVersion];
  return [
    projectId,
    change,
    seen?.plan?.rowVersion,
    seen?.entries.map(version),
    seen?.externals.map(version),
  ];
}

/**
 * One change. Every write answers with the whole tree, which goes straight to the page; a failure
 * reads it again, since somebody else may have changed it.
 */
export function useTreeChange(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keyFor = useOperationKey();
  const queryKey = planKey(scope, projectId);
  return useMutation({
    mutationFn: async (change: TreeChange): Promise<EmergencyPlanView> => {
      const seen = queryClient.getQueryData<EmergencyPlanView>(queryKey);
      const key = keyFor(operation(projectId, change, seen));
      const answer = await send(client, projectId, change, key);
      if (answer.status !== 200) throw unexpectedAnswer(change.kind, answer.status);
      return answer.data;
    },
    onSuccess: (tree) => {
      queryClient.setQueryData(queryKey, tree);
    },
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
}

/**
 * Prints the poster. The tree is read again first, so the sheet carries the numbers as they are
 * now; the server refuses an empty one and records that it was printed.
 */
export function usePosterPrint(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = planKey(scope, projectId);
  return useMutation({
    mutationFn: async (): Promise<EmergencyPlanView> => {
      const answer: RouteResult<typeof getEmergencyPosterRoute> = await client.call(
        getEmergencyPosterRoute,
        { params: { projectId } },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(getEmergencyPosterRoute.operationId, answer.status);
      }
      return answer.data;
    },
    onSuccess: (tree) => {
      // The page shows what was read before the print dialog opens.
      flushSync(() => {
        queryClient.setQueryData(queryKey, tree);
      });
      window.print();
    },
  });
}
