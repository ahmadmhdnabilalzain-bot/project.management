import {
  addressHintRoute,
  adoptHintRoute,
  dismissHintRoute,
  getHintRunRoute,
  giveHintFeedbackRoute,
  listHintsRoute,
  requestHintRunsRoute,
  type AdoptHintRequest,
  type Hint,
  type HintFeedbackRequest,
  type HintRun,
  type HintRunMode,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { pollEvery } from '../../api/polling';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { submittalsKey } from '../submittals/submittal-queries';

const RUN_POLL_MS = 3_000;

const isActive = (run: HintRun) => run.status === 'queued' || run.status === 'running';

/** "Not found" is how the server says the hints are off here: the card then stays away. */
const isOff = (error: unknown) => error instanceof ApiError && error.status === 404;

export function useHints(scope: ProjectScope, projectId: string, revisionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...submittalsKey(scope, projectId), 'hints', revisionId],
    queryFn: async ({ signal }): Promise<readonly Hint[]> => {
      const { data, status } = await client.call(listHintsRoute, {
        signal,
        params: { projectId },
        query: { submittalRevisionId: revisionId },
      });
      if (!('data' in data)) throw unexpectedAnswer(listHintsRoute.operationId, status);
      return data.data;
    },
  });
  return {
    ...query,
    isOff: isOff(query.error),
    data: unlessRefused(query.data, query.error),
  };
}

/** Asks for a run of each file, then asks after them until every one has ended. */
export function useHintRuns(scope: ProjectScope, projectId: string, revisionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const hintsKey = [...submittalsKey(scope, projectId), 'hints', revisionId];
  const [asked, setAsked] = useState<readonly HintRun[]>([]);

  const start = useMutation({
    mutationFn: async (mode: HintRunMode): Promise<readonly HintRun[]> => {
      const { data, status } = await client.call(requestHintRunsRoute, {
        params: { projectId, revisionId },
        body: { mode },
      });
      if (!('data' in data)) throw unexpectedAnswer(requestHintRunsRoute.operationId, status);
      return data.data;
    },
    onSuccess: setAsked,
  });

  const runs = useQuery({
    queryKey: [...hintsKey, 'runs', asked.map((run) => run.id)],
    enabled: asked.some(isActive),
    // Asked by a timer: a screen nobody attends must not keep its session alive.
    refetchInterval: pollEvery(RUN_POLL_MS),
    queryFn: async ({ signal }): Promise<readonly HintRun[]> =>
      Promise.all(
        asked.map(async (run) => {
          const { data, status } = await client.call(getHintRunRoute, {
            signal,
            params: { projectId, runId: run.id },
            isBackground: true,
          });
          if (!('status' in data) || !('hintCount' in data)) {
            throw unexpectedAnswer(getHintRunRoute.operationId, status);
          }
          return data;
        }),
      ),
  });

  const now = runs.data ?? asked;
  const isRunning = start.isPending || now.some(isActive);
  const ended = now.length > 0 && !isRunning;
  useEffect(() => {
    if (ended) void queries.invalidateQueries({ queryKey: hintsKey, exact: true });
    // The key is made anew on each render; the run ending is what asks for the hints again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  return { start, runs: now, isRunning, ended };
}

export type HintAct =
  | { readonly kind: 'dismiss' | 'address'; readonly hint: Hint }
  | { readonly kind: 'feedback'; readonly hint: Hint; readonly answer: HintFeedbackRequest }
  | { readonly kind: 'adopt'; readonly hint: Hint; readonly comment: AdoptHintRequest };

export function useHintAction(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (act: HintAct): Promise<void> => {
      const params = { projectId, hintId: act.hint.id };
      const ifMatch = act.hint.rowVersion;
      switch (act.kind) {
        case 'dismiss':
          await client.call(dismissHintRoute, { params, ifMatch });
          return;
        case 'address':
          await client.call(addressHintRoute, { params, ifMatch });
          return;
        case 'feedback':
          await client.call(giveHintFeedbackRoute, { params, body: act.answer });
          return;
        case 'adopt':
          await client.call(adoptHintRoute, {
            params,
            ifMatch,
            body: act.comment,
            idempotencyKey: keyFor(['adopt', act.hint.id, ifMatch, act.comment]),
          });
      }
    },
    // Whatever was answered, what is shown is read again: a refusal may mean it moved on. An
    // adopted hint also adds a comment, which is read with the rest of the submittal.
    onSettled: () => queries.invalidateQueries({ queryKey: submittalsKey(scope, projectId) }),
  });
}
