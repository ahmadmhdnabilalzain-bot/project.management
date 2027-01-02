import {
  createVariationRoute,
  decideWorkflowStepRoute,
  editVariationRoute,
  getVariationPriceRoute,
  getVariationRoute,
  listVariationsRoute,
  putVariationPriceRoute,
  recallVariationRoute,
  serveEarlyWarningRoute,
  submitVariationRoute,
  withdrawVariationRoute,
  type CreateVariation,
  type EditVariation,
  type StepDecisionBody,
  type VariationAction,
  type VariationDetail,
  type VariationList,
  type VariationPrice,
  type VariationPriceInput,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const variationsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'variations'] as const;

export function useVariationRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...variationsKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<VariationList> => {
      const { data, status } = await client.call(listVariationsRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listVariationsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useVariation(scope: ProjectScope, projectId: string, variationId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...variationsKey(scope, projectId), variationId],
    queryFn: async ({ signal }): Promise<VariationDetail> => {
      const { data, status } = await client.call(getVariationRoute, {
        signal,
        params: { projectId, variationId },
      });
      if (!('actions' in data)) throw unexpectedAnswer(getVariationRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Where a price lives: under its contract, which is where the money wall stands. */
export interface PriceAddress {
  readonly contractId: string;
  readonly variationId: string;
}

export function useVariationPrice(scope: ProjectScope, projectId: string, address: PriceAddress) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...variationsKey(scope, projectId), address.variationId, 'price'],
    queryFn: async ({ signal }): Promise<VariationPrice> => {
      const { data, status } = await client.call(getVariationPriceRoute, {
        signal,
        params: { projectId, ...address },
      });
      if (!('currency' in data)) {
        throw unexpectedAnswer(getVariationPriceRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the register and the record are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: variationsKey(scope, projectId) });
}

export function useSaveVariation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly variation: undefined; readonly body: CreateVariation }
        | { readonly variation: VariationDetail; readonly body: EditVariation },
    ): Promise<VariationDetail> => {
      const { data, status } = save.variation
        ? await client.call(editVariationRoute, {
            params: { projectId, variationId: save.variation.id },
            body: save.body,
            ifMatch: save.variation.rowVersion,
          })
        : await client.call(createVariationRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      if (!('actions' in data)) throw unexpectedAnswer(createVariationRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  serve_early_warning: serveEarlyWarningRoute,
  submit: submitVariationRoute,
  recall: recallVariationRoute,
  withdraw: withdrawVariationRoute,
} as const;
export type VariationCommand = Exclude<VariationAction, 'edit'>;

export function useVariationCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      variation,
      body = {},
    }: {
      readonly command: VariationCommand;
      readonly variation: Pick<VariationDetail, 'id' | 'rowVersion'>;
      readonly body?: object;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, variationId: variation.id },
        body,
        ifMatch: variation.rowVersion,
        idempotencyKey: keyFor([command, variation.id, variation.rowVersion, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useSavePrice(scope: ProjectScope, projectId: string, address: PriceAddress) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      price,
      body,
    }: {
      readonly price: VariationPrice | undefined;
      readonly body: VariationPriceInput;
    }): Promise<void> => {
      await client.call(putVariationPriceRoute, {
        params: { projectId, ...address },
        body,
        ...(price === undefined ? {} : { ifMatch: price.rowVersion }),
      });
    },
    onSettled: refresh,
  });
}

/** The decision of the step the server offers this person, through the approval engine. */
export function useDecideVariation(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      step,
      body,
    }: {
      readonly step: NonNullable<VariationDetail['openStep']>;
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
