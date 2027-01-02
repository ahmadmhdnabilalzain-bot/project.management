import {
  acknowledgeNcrRoute,
  closeNcrRoute,
  createNcrRoute,
  decideWorkflowStepRoute,
  editNcrRoute,
  effectivenessNcrRoute,
  getNcrCostRoute,
  getNcrRoute,
  issueNcrRoute,
  listNcrsRoute,
  ncrChoicesRoute,
  putNcrCostRoute,
  putNcrNoContractDecisionRoute,
  rectifiedNcrRoute,
  reinspectionNcrRoute,
  respondNcrRoute,
  voidNcrRoute,
  type CreateNcrRequest,
  type EditNcrRequest,
  type NcrChoices,
  type NcrCost,
  type NcrCostRequest,
  type NcrDetail,
  type NcrList,
  type NcrNoContractDecisionRequest,
  type NcrResponseRequest,
  type NcrSeverity,
  type NcrStatus,
  type StepDecisionBody,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

export const ncrsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'ncrs'] as const;

export interface NcrFilter {
  readonly status?: NcrStatus | undefined;
  readonly severity?: NcrSeverity | undefined;
}

export function useNcrList(scope: ProjectScope, projectId: string, filter: NcrFilter) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...ncrsKey(scope, projectId), 'list', filter],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<NcrList> => {
      const { data, status } = await client.call(listNcrsRoute, {
        signal,
        params: { projectId },
        query: { ...filter, cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listNcrsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useNcrChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...ncrsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<NcrChoices> => {
      const { data, status } = await client.call(ncrChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('canCreate' in data)) throw unexpectedAnswer(ncrChoicesRoute.operationId, status);
      return data;
    },
  });
}

export function useNcr(scope: ProjectScope, projectId: string, ncrId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...ncrsKey(scope, projectId), 'one', ncrId],
    queryFn: async ({ signal }): Promise<NcrDetail> => {
      const { data, status } = await client.call(getNcrRoute, {
        signal,
        params: { projectId, ncrId },
      });
      if (!('responses' in data)) throw unexpectedAnswer(getNcrRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The amount and its reason; the server answers 404 to whoever is not a side of the contract. */
export function useNcrCost(
  scope: ProjectScope,
  projectId: string,
  ncrId: string,
  isAsked: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...ncrsKey(scope, projectId), 'cost', ncrId],
    enabled: isAsked,
    queryFn: async ({ signal }): Promise<NcrCost> => {
      const { data, status } = await client.call(getNcrCostRoute, {
        signal,
        params: { projectId, ncrId },
      });
      if (!('decision' in data)) throw unexpectedAnswer(getNcrCostRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

type Step = 'issue' | 'acknowledge' | 'close';
const STEP_ROUTES = {
  issue: issueNcrRoute,
  acknowledge: acknowledgeNcrRoute,
  close: closeNcrRoute,
} as const;

/** A change to one report, at the version the person saw. */
export type NcrCommand =
  | { readonly kind: Step }
  | { readonly kind: 'edit'; readonly body: EditNcrRequest }
  | { readonly kind: 'void'; readonly reason: string }
  | { readonly kind: 'respond'; readonly body: NcrResponseRequest }
  | { readonly kind: 'rectified' | 'effectiveness'; readonly note: string }
  | { readonly kind: 'reinspection'; readonly inspectionRequestId: string }
  | { readonly kind: 'decideCost'; readonly body: NcrCostRequest }
  | { readonly kind: 'decideWithoutContract'; readonly body: NcrNoContractDecisionRequest }
  | {
      readonly kind: 'decide';
      readonly step: { readonly stepId: string; readonly rowVersion: number };
      readonly body: StepDecisionBody;
    };

export function useNcrCommand(scope: ProjectScope, projectId: string, ncrId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      rowVersion,
    }: {
      readonly command: NcrCommand;
      readonly rowVersion: number;
    }): Promise<void> => {
      const at = { params: { projectId, ncrId }, ifMatch: rowVersion };
      const once = { ...at, idempotencyKey: keyFor([ncrId, rowVersion, command]) };
      switch (command.kind) {
        case 'issue':
        case 'acknowledge':
        case 'close':
          await client.call(STEP_ROUTES[command.kind], once);
          return;
        case 'edit':
          await client.call(editNcrRoute, { ...at, body: command.body });
          return;
        case 'void':
          await client.call(voidNcrRoute, { ...once, body: { reason: command.reason } });
          return;
        case 'respond':
          await client.call(respondNcrRoute, { ...once, body: command.body });
          return;
        case 'rectified':
          await client.call(rectifiedNcrRoute, { ...once, body: { note: command.note } });
          return;
        case 'effectiveness':
          await client.call(effectivenessNcrRoute, { ...once, body: { note: command.note } });
          return;
        case 'reinspection':
          await client.call(reinspectionNcrRoute, {
            ...once,
            body: { inspectionRequestId: command.inspectionRequestId },
          });
          return;
        case 'decideCost':
          await client.call(putNcrCostRoute, { ...at, body: command.body });
          return;
        case 'decideWithoutContract':
          await client.call(putNcrNoContractDecisionRoute, { ...at, body: command.body });
          return;
        case 'decide':
          await client.call(decideWorkflowStepRoute, {
            params: { projectId, stepId: command.step.stepId },
            ifMatch: command.step.rowVersion,
            body: command.body,
            idempotencyKey: keyFor([command.step, command.body]),
          });
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: ncrsKey(scope, projectId) }),
  });
}

export function useCreateNcr(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateNcrRequest): Promise<string> => {
      const { data, status } = await client.call(createNcrRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor([body]),
      });
      if (!('id' in data)) throw unexpectedAnswer(createNcrRoute.operationId, status);
      return data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: ncrsKey(scope, projectId) }),
  });
}
