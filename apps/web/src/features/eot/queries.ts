import {
  createEotClaimRoute,
  decideWorkflowStepRoute,
  determineEotClaimRoute,
  editEotClaimRoute,
  getEotClaimRoute,
  listEotClaimsRoute,
  submitEotClaimRoute,
  withdrawEotClaimRoute,
  type CreateEotClaim,
  type EditEotClaim,
  type EotClaimDetail,
  type EotClaimList,
  type StepDecisionBody,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const claimsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'eot-claims'] as const;

export function useClaimRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...claimsKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<EotClaimList> => {
      const { data, status } = await client.call(listEotClaimsRoute, {
        signal,
        params: { projectId },
        query: { cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('nextCursor' in data)) throw unexpectedAnswer(listEotClaimsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useClaim(scope: ProjectScope, projectId: string, eotClaimId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...claimsKey(scope, projectId), eotClaimId],
    queryFn: async ({ signal }): Promise<EotClaimDetail> => {
      const { data, status } = await client.call(getEotClaimRoute, {
        signal,
        params: { projectId, eotClaimId },
      });
      if (!('actions' in data)) throw unexpectedAnswer(getEotClaimRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the register and the record are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: claimsKey(scope, projectId) });
}

export function useSaveClaim(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly claim: undefined; readonly body: CreateEotClaim }
        | { readonly claim: EotClaimDetail; readonly body: EditEotClaim },
    ): Promise<EotClaimDetail> => {
      const { data, status } = save.claim
        ? await client.call(editEotClaimRoute, {
            params: { projectId, eotClaimId: save.claim.id },
            body: save.body,
            ifMatch: save.claim.rowVersion,
          })
        : await client.call(createEotClaimRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      if (!('actions' in data)) throw unexpectedAnswer(createEotClaimRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = { submit: submitEotClaimRoute, withdraw: withdrawEotClaimRoute } as const;
export type ClaimCommand = keyof typeof COMMANDS;

export function useClaimCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      claim,
    }: {
      readonly command: ClaimCommand;
      readonly claim: Pick<EotClaimDetail, 'id' | 'rowVersion'>;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, eotClaimId: claim.id },
        ifMatch: claim.rowVersion,
        idempotencyKey: keyFor([command, claim.id, claim.rowVersion]),
      });
    },
    onSettled: refresh,
  });
}

export function useDetermine(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      claim,
      daysDetermined,
    }: {
      readonly claim: Pick<EotClaimDetail, 'id' | 'rowVersion'>;
      readonly daysDetermined: number;
    }): Promise<void> => {
      await client.call(determineEotClaimRoute, {
        params: { projectId, eotClaimId: claim.id },
        body: { daysDetermined },
        ifMatch: claim.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

/** The decision of the step the server offers this person, through the approval engine. */
export function useDecideClaim(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      step,
      body,
    }: {
      readonly step: NonNullable<EotClaimDetail['openStep']>;
      readonly body: StepDecisionBody;
    }): Promise<void> => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body,
        ifMatch: step.rowVersion,
        idempotencyKey: keyFor([step, body]),
      });
    },
    onSettled: refresh,
  });
}
