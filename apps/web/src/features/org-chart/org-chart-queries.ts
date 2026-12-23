import {
  createHolderRoute,
  createPositionRoute,
  getOrgChartRoute,
  type OrgChart,
  removePositionRoute,
  updateHolderRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../submittals/operation-key';

const chartKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'org-chart'] as const;

export function useOrgChart(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: chartKey(scope, projectId),
    queryFn: async ({ signal }): Promise<OrgChart> => {
      const answer: RouteResult<typeof getOrgChartRoute> = await client.call(getOrgChartRoute, {
        signal,
        params: { projectId },
      });
      // The client has already held the body against the route's schema for its status.
      if (answer.status !== 200) {
        throw unexpectedAnswer(getOrgChartRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** What a person can ask for on the chart. */
export type ChartChange =
  | {
      readonly kind: 'addSeat';
      readonly participantId: string;
      readonly staffRoleId: string;
      readonly slotLabel?: string;
    }
  | { readonly kind: 'holdByUser'; readonly positionId: string; readonly userId: string }
  | {
      readonly kind: 'holdByContact';
      readonly positionId: string;
      readonly contactName: string;
      readonly contactWorkPhone?: string;
      readonly contactWorkEmail?: string;
    }
  | {
      readonly kind: 'endHolding';
      readonly positionId: string;
      readonly holderId: string;
      readonly rowVersion: number;
      readonly validTo: string;
    }
  | { readonly kind: 'removeSeat'; readonly positionId: string; readonly rowVersion: number };

/** One change, then the chart is read again whatever the answer was. */
export function useChartChange(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (change: ChartChange): Promise<void> => {
      const idempotencyKey = keyFor([projectId, change]);
      const ok = (status: number, operation: string) => {
        if (status >= 300) throw unexpectedAnswer(operation, status);
      };
      switch (change.kind) {
        case 'addSeat': {
          const { kind: _, ...body } = change;
          const { status } = await client.call(createPositionRoute, {
            params: { projectId },
            body,
            idempotencyKey,
          });
          ok(status, createPositionRoute.operationId);
          return;
        }
        case 'holdByUser':
        case 'holdByContact': {
          const { kind, positionId, ...rest } = change;
          const { status } = await client.call(createHolderRoute, {
            params: { projectId, positionId },
            body: { kind: kind === 'holdByUser' ? 'user' : 'contact', ...rest },
            idempotencyKey,
          });
          ok(status, createHolderRoute.operationId);
          return;
        }
        case 'endHolding': {
          const { status } = await client.call(updateHolderRoute, {
            params: { projectId, positionId: change.positionId, holderId: change.holderId },
            body: { validTo: change.validTo },
            ifMatch: change.rowVersion,
          });
          ok(status, updateHolderRoute.operationId);
          return;
        }
        case 'removeSeat': {
          const { status } = await client.call(removePositionRoute, {
            params: { projectId, positionId: change.positionId },
            ifMatch: change.rowVersion,
          });
          ok(status, removePositionRoute.operationId);
        }
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: chartKey(scope, projectId) }),
  });
}
