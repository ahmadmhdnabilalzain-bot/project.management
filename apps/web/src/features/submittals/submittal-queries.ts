import {
  createSignatureChallengeRoute,
  createSubmittalRoute,
  decideWorkflowStepRoute,
  getSubmittalRoute,
  listSubmittalSignaturesRoute,
  listSubmittalsRoute,
  recallSubmittalRoute,
  startSubmittalRevisionRoute,
  submitSubmittalRoute,
  updateSubmittalRoute,
  withdrawSubmittalRoute,
  type CreateSubmittalRequest,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
  type StepDecisionBody,
  type SubmittalDetail,
  type SubmittalListResponse,
  type SubmittalSignature,
  type UpdateSubmittalRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { MIN_SEARCH_LENGTH } from '../document-control/register-filters';
import { useOperationKey } from './operation-key';
import type { RegisterView } from './register-view';

/** Under the project's key, so it is dropped with the project's own answers. */
const submittalsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'submittals'] as const;

export function useSubmittalRegister(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...submittalsKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<SubmittalListResponse> => {
      const { data, status } = await client.call(listSubmittalsRoute, {
        signal,
        params: { projectId },
        query: {
          'filter[waitingOn]': view.view === 'all' ? undefined : 'me',
          q: view.q !== undefined && view.q.length >= MIN_SEARCH_LENGTH ? view.q : undefined,
          cursor: pageParam,
        },
      });
      if (!('page' in data)) throw unexpectedAnswer(listSubmittalsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSubmittal(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...submittalsKey(scope, projectId), submittalId],
    queryFn: async ({ signal }): Promise<SubmittalDetail> => {
      const { data, status } = await client.call(getSubmittalRoute, {
        signal,
        params: { projectId, submittalId },
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(getSubmittalRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * Whatever a change answers, the register and the record are read again: after a refusal because
 * someone else changed it, the person has to see what they changed.
 */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: submittalsKey(scope, projectId) });
}

export function useCreateSubmittal(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateSubmittalRequest): Promise<SubmittalDetail> => {
      const { data, status } = await client.call(createSubmittalRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(createSubmittalRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export function useUpdateSubmittal(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      submittal,
      body,
    }: {
      readonly submittal: SubmittalDetail;
      readonly body: UpdateSubmittalRequest;
    }): Promise<SubmittalDetail> => {
      const { data, status } = await client.call(updateSubmittalRoute, {
        params: { projectId, submittalId: submittal.id },
        body,
        ifMatch: submittal.rowVersion,
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(updateSubmittalRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

const COMMANDS = {
  submit: submitSubmittalRoute,
  recall: recallSubmittalRoute,
  withdraw: withdrawSubmittalRoute,
  startRevision: startSubmittalRevisionRoute,
} as const;
export type SubmittalCommand = keyof typeof COMMANDS;

export function useSubmittalCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      submittal,
    }: {
      readonly command: SubmittalCommand;
      readonly submittal: SubmittalDetail;
    }): Promise<void> => {
      await client.call(COMMANDS[command], {
        params: { projectId, submittalId: submittal.id },
        body: {},
        ifMatch: submittal.rowVersion,
        idempotencyKey: keyFor([command, submittal.id, submittal.rowVersion]),
      });
    },
    onSettled: refresh,
  });
}

/** A decision on a review step belongs to the workflow engine, not to the submittal. */
export function useStepDecision(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      stepId,
      rowVersion,
      body,
    }: {
      readonly stepId: string;
      readonly rowVersion: number;
      readonly body: StepDecisionBody;
    }): Promise<void> => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId },
        body,
        ifMatch: rowVersion,
        idempotencyKey: keyFor([stepId, rowVersion, body]),
        // A signed decision is typed once: the screen keeps it across a sign-in.
        keepsInput: body.signature !== undefined,
      });
    },
    onSettled: refresh,
  });
}

/** Asks the server to fix what is about to be signed; the answer is what the signer is shown. */
export function useSigningChallenge(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: SignatureChallengeRequest;
      /** The version of the record the person was looking at. */
      readonly rowVersion: number;
    }): Promise<SignatureChallengeResponse> => {
      const { data, status } = await client.call(createSignatureChallengeRoute, {
        params: { projectId },
        body,
        ifMatch: rowVersion,
        keepsInput: true,
      });
      if (!('challengeId' in data)) {
        throw unexpectedAnswer(createSignatureChallengeRoute.operationId, status);
      }
      return data;
    },
  });
}

/** Each signature with the verdict of a check made as it was read. */
export function useSubmittalSignatures(
  scope: ProjectScope,
  projectId: string,
  submittal: Pick<SubmittalDetail, 'id' | 'rowVersion'>,
  isDue: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [
      ...submittalsKey(scope, projectId),
      submittal.id,
      'signatures',
      submittal.rowVersion,
    ],
    enabled: isDue,
    queryFn: async ({ signal }): Promise<readonly SubmittalSignature[]> => {
      const { data, status } = await client.call(listSubmittalSignaturesRoute, {
        signal,
        params: { projectId, submittalId: submittal.id },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listSubmittalSignaturesRoute.operationId, status);
      }
      return data.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
