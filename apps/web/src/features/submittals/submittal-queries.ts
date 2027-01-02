import {
  answerSubmittalClarificationRoute,
  askStepClarificationRoute,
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
import {
  focusManager,
  noop,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { MIN_SEARCH_LENGTH } from '../document-control/register-filters';
import { useOperationKey } from '../../api/use-operation-key';
import type { RegisterView } from './register-view';

/** How often the record is read while a copy is being made. */
const COPY_POLL_MS = 4_000;

/** Under the project's key, so it is dropped with the project's own answers. */
export const submittalsKey = (scope: ProjectScope, projectId: string) =>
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
          'filter[waitingOn]': view.view === undefined ? 'me' : undefined,
          'filter[state]': view.view === 'all' ? view.state : undefined,
          'filter[review]': view.view === 'late' ? 'late' : undefined,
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
  const { queryKey, ask } = useRecord(scope, projectId, submittalId);
  const query = useQuery({ queryKey, queryFn: ask(false) });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * Reads the record again while a file's copy for review is being made. Marked as asked by a
 * timer: a screen nobody attends must not keep its session alive.
 */
export function useWatchCopies(
  scope: ProjectScope,
  projectId: string,
  submittal: SubmittalDetail | undefined,
) {
  const queries = useQueryClient();
  const { queryKey, ask } = useRecord(scope, projectId, submittal?.id ?? '');
  const isMaking = submittal?.files.some((file) => file.copyState === 'pending') === true;
  const askAgain = useEffectEvent(() => {
    // A hidden tab asks nothing: coming back to it asks.
    if (!focusManager.isFocused()) return;
    // The failure, if any, lands in the query's state like any other.
    void queries.query({ queryKey, queryFn: ask(true), staleTime: 0 }).catch(noop);
  });
  useEffect(() => {
    if (!isMaking) return undefined;
    const timer = setInterval(() => {
      askAgain();
    }, COPY_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isMaking, submittal?.id]);
}

function useRecord(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { readonly signal: AbortSignal }): Promise<SubmittalDetail> => {
      const { data, status } = await client.call(getSubmittalRoute, {
        signal,
        params: { projectId, submittalId },
        isBackground,
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(getSubmittalRoute.operationId, status);
      }
      return data;
    };
  return { queryKey: [...submittalsKey(scope, projectId), submittalId], ask };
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

export function useAskClarification(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      stepId,
      rowVersion,
      question,
    }: {
      readonly stepId: string;
      readonly rowVersion: number;
      readonly question: string;
    }): Promise<void> => {
      await client.call(askStepClarificationRoute, {
        params: { projectId, stepId },
        body: { question },
        ifMatch: rowVersion,
        idempotencyKey: keyFor([stepId, rowVersion, question]),
      });
    },
    onSettled: refresh,
  });
}

export function useAnswerClarification(
  scope: ProjectScope,
  projectId: string,
  submittalId: string,
) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: { readonly stepId: string; readonly answer: string }) => {
      await client.call(answerSubmittalClarificationRoute, {
        params: { projectId, submittalId },
        body,
        idempotencyKey: keyFor(['answer', submittalId, body]),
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
