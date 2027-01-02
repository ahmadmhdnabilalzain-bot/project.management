import {
  answerDecisionRoute,
  createDecisionFileRoute,
  createDecisionOptionRoute,
  createDecisionRoute,
  type CreateDecisionFileRequest,
  type CreateDecisionOptionRequest,
  type CreateDecisionRequest,
  type DecisionDetail,
  type DecisionListResponse,
  type DecisionParties,
  type DecisionUpdateList,
  getDecisionRoute,
  listDecisionPartiesRoute,
  listDecisionsRoute,
  listDecisionUpdatesRoute,
  removeDecisionFileRoute,
  removeDecisionOptionRoute,
  returnDecisionRoute,
  submitDecisionRoute,
  supersedeDecisionRoute,
  updateDecisionOptionRoute,
  updateDecisionRoute,
  type UpdateDecisionOptionRequest,
  type UpdateDecisionRequest,
  withdrawDecisionRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { filesKey } from '../submittals/file-queries';
import type { RegisterView } from './register-view';

/** The attachment record type of the files of a decision. */
export const DECISION_RECORD_TYPE = 'client_decision';

/** Under the project's key, so it is dropped with the project's own answers. */
const decisionsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'client-decisions'] as const;

export function useDecisionRegister(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...decisionsKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<DecisionListResponse> => {
      const { data, status } = await client.call(listDecisionsRoute, {
        signal,
        params: { projectId },
        query: {
          mine: view.view === undefined ? 'true' : undefined,
          overdue: view.view === 'late' ? 'true' : undefined,
          status: view.state,
          cursor: pageParam === '' ? undefined : pageParam,
        },
      });
      if (!('page' in data)) throw unexpectedAnswer(listDecisionsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDecision(scope: ProjectScope, projectId: string, decisionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...decisionsKey(scope, projectId), decisionId],
    queryFn: async ({ signal }): Promise<DecisionDetail> => {
      const { data, status } = await client.call(getDecisionRoute, {
        signal,
        params: { projectId, decisionId },
      });
      if (!('options' in data)) throw unexpectedAnswer(getDecisionRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDecisionHistory(scope: ProjectScope, projectId: string, decisionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...decisionsKey(scope, projectId), decisionId, 'history'],
    queryFn: async ({ signal }): Promise<DecisionUpdateList> => {
      const { data, status } = await client.call(listDecisionUpdatesRoute, {
        signal,
        params: { projectId, decisionId },
      });
      if (status !== 200 || !('data' in data)) {
        throw unexpectedAnswer(listDecisionUpdatesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDecisionParties(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...decisionsKey(scope, projectId), 'parties'],
    queryFn: async ({ signal }): Promise<DecisionParties> => {
      const { data, status } = await client.call(listDecisionPartiesRoute, {
        signal,
        params: { projectId },
      });
      if (!('addressees' in data)) {
        throw unexpectedAnswer(listDecisionPartiesRoute.operationId, status);
      }
      return data;
    },
  });
}

/** Whatever a change answers, the register, the record, its history and its files are read again. */
export function useRefreshDecisions(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return async () => {
    // A file taken off a decision is also taken out of the list of its uploads.
    await Promise.all(
      [decisionsKey(scope, projectId), filesKey(scope, projectId)].map((queryKey) =>
        queries.invalidateQueries({ queryKey }),
      ),
    );
  };
}

const answered = (data: object, operationId: string, status: number): DecisionDetail => {
  if (!('options' in data)) throw unexpectedAnswer(operationId, status);
  return data as DecisionDetail;
};

/** A new decision, or a change to one that is not with the client. */
export function useSaveDecision(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshDecisions(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (
      save:
        | { readonly decision: undefined; readonly body: CreateDecisionRequest }
        | { readonly decision: DecisionDetail; readonly body: UpdateDecisionRequest },
    ): Promise<DecisionDetail> => {
      const { data, status } = save.decision
        ? await client.call(updateDecisionRoute, {
            params: { projectId, decisionId: save.decision.id },
            body: save.body,
            ifMatch: save.decision.rowVersion,
          })
        : await client.call(createDecisionRoute, {
            params: { projectId },
            body: save.body,
            idempotencyKey: keyFor(['create', save.body]),
          });
      return answered(data, createDecisionRoute.operationId, status);
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  submit: submitDecisionRoute,
  answer: answerDecisionRoute,
  return: returnDecisionRoute,
  withdraw: withdrawDecisionRoute,
  supersede: supersedeDecisionRoute,
} as const;
export type DecisionCommand = keyof typeof COMMANDS;

export function useDecisionCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefreshDecisions(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      decision,
      body = {},
    }: {
      readonly command: DecisionCommand;
      readonly decision: Pick<DecisionDetail, 'id' | 'rowVersion'>;
      readonly body?: object;
    }): Promise<DecisionDetail> => {
      const { data, status } = await client.call(COMMANDS[command], {
        params: { projectId, decisionId: decision.id },
        body,
        ifMatch: decision.rowVersion,
        idempotencyKey: keyFor([command, decision.id, decision.rowVersion, body]),
      });
      return answered(data, COMMANDS[command].operationId, status);
    },
    onSettled: refresh,
  });
}

export type PartChange =
  | { readonly change: 'addOption'; readonly body: CreateDecisionOptionRequest }
  | {
      readonly change: 'updateOption';
      readonly optionId: string;
      readonly body: UpdateDecisionOptionRequest;
    }
  | { readonly change: 'removeOption'; readonly optionId: string }
  | { readonly change: 'addFile'; readonly body: CreateDecisionFileRequest }
  | { readonly change: 'removeFile'; readonly fileId: string };

/** The options and the files of a decision. */
export function useDecisionPart(
  scope: ProjectScope,
  projectId: string,
  decision: Pick<DecisionDetail, 'id' | 'rowVersion'>,
) {
  const client = useApiClient();
  const refresh = useRefreshDecisions(scope, projectId);
  const keyFor = useOperationKey();
  const params = { projectId, decisionId: decision.id };
  return useMutation({
    mutationFn: async (part: PartChange): Promise<void> => {
      switch (part.change) {
        case 'addOption':
          await client.call(createDecisionOptionRoute, {
            params,
            body: part.body,
            idempotencyKey: keyFor([part, decision.rowVersion]),
          });
          return;
        case 'updateOption':
          await client.call(updateDecisionOptionRoute, {
            params: { ...params, optionId: part.optionId },
            body: part.body,
            ifMatch: decision.rowVersion,
          });
          return;
        case 'removeOption':
          await client.call(removeDecisionOptionRoute, {
            params: { ...params, optionId: part.optionId },
          });
          return;
        case 'addFile':
          await client.call(createDecisionFileRoute, {
            params,
            body: part.body,
            idempotencyKey: keyFor([part, decision.rowVersion]),
          });
          return;
        case 'removeFile':
          await client.call(removeDecisionFileRoute, {
            params: { ...params, fileId: part.fileId },
          });
      }
    },
    onSettled: refresh,
  });
}
