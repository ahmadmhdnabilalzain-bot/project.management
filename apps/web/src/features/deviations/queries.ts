import {
  createDeviationRoute,
  decideWorkflowStepRoute,
  editDeviationRoute,
  getDeviationCostRoute,
  getDeviationRoute,
  listDeviationsRoute,
  putDeviationCostRoute,
  startDeviationAssessmentRoute,
  supersedeDeviationRoute,
  withdrawDeviationRoute,
  type CreateDeviation,
  type DeviationCost,
  type DeviationCostInput,
  type DeviationDetail,
  type DeviationList,
  type EditDeviation,
  type StepDecisionBody,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const deviationsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'deviations'] as const;

export function useDeviationRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...deviationsKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<DeviationList> => {
      const { data, status } = await client.call(listDeviationsRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listDeviationsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDeviation(scope: ProjectScope, projectId: string, deviationId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...deviationsKey(scope, projectId), deviationId],
    queryFn: async ({ signal }): Promise<DeviationDetail> => {
      const { data, status } = await client.call(getDeviationRoute, {
        signal,
        params: { projectId, deviationId },
      });
      if (!('actions' in data)) throw unexpectedAnswer(getDeviationRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Where a cost lives: under its contract, which is where the money wall stands. */
export interface CostAddress {
  readonly contractId: string;
  readonly deviationId: string;
}

export function useDeviationCost(scope: ProjectScope, projectId: string, address: CostAddress) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...deviationsKey(scope, projectId), address.deviationId, 'cost'],
    queryFn: async ({ signal }): Promise<DeviationCost> => {
      const { data, status } = await client.call(getDeviationCostRoute, {
        signal,
        params: { projectId, ...address },
      });
      if (!('currency' in data)) {
        throw unexpectedAnswer(getDeviationCostRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the register and the record are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: deviationsKey(scope, projectId) });
}

export function useSaveDeviation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly deviation: undefined; readonly body: CreateDeviation }
        | { readonly deviation: DeviationDetail; readonly body: EditDeviation },
    ): Promise<DeviationDetail> => {
      const { data, status } = save.deviation
        ? await client.call(editDeviationRoute, {
            params: { projectId, deviationId: save.deviation.id },
            body: save.body,
            ifMatch: save.deviation.rowVersion,
          })
        : await client.call(createDeviationRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      if (!('actions' in data)) throw unexpectedAnswer(createDeviationRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  start_assessment: startDeviationAssessmentRoute,
  withdraw: withdrawDeviationRoute,
  supersede: supersedeDeviationRoute,
} as const;
export type DeviationCommand = keyof typeof COMMANDS;

export function useDeviationCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      deviation,
      body,
    }: {
      readonly command: DeviationCommand;
      readonly deviation: Pick<DeviationDetail, 'id' | 'rowVersion'>;
      readonly body: object;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, deviationId: deviation.id },
        body,
        ifMatch: deviation.rowVersion,
        idempotencyKey: keyFor([command, deviation.id, deviation.rowVersion, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useSaveCost(scope: ProjectScope, projectId: string, address: CostAddress) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      cost,
      body,
    }: {
      readonly cost: DeviationCost | undefined;
      readonly body: DeviationCostInput;
    }): Promise<void> => {
      await client.call(putDeviationCostRoute, {
        params: { projectId, ...address },
        body,
        ...(cost === undefined ? {} : { ifMatch: cost.rowVersion }),
      });
    },
    onSettled: refresh,
  });
}

/** The decision of the step the server offers this person, through the approval engine. */
export function useDecideDeviation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      step,
      body,
    }: {
      readonly step: NonNullable<DeviationDetail['openStep']>;
      readonly body: StepDecisionBody;
    }): Promise<void> => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body,
        ifMatch: step.rowVersion,
        idempotencyKey: keyFor([step, body]),
        // A signed decision is typed once: the screen keeps it across a sign-in.
        keepsInput: body.signature !== undefined,
      });
    },
    onSettled: refresh,
  });
}
