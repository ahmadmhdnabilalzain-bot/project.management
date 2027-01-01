import { blockerChoicesRoute, type BlockerDirectory } from '@pm/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { unexpectedAnswer } from '../../api/answers';
import { ApiError } from '../../api/errors';
import { onDraftsChanged, openOutbox } from './offline/session';

/** A refusal is an answer, unlike a lost signal. Hidden and missing look the same. */
const isRefusal = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 403);

/**
 * What the form offers, or `null` when the server refuses it to this person. Kept in memory for as
 * long as the page lives, so a lost signal keeps whichever of the two was last answered.
 */
export function useBlockerChoices(projectId: string) {
  const client = useApiClient();
  return useQuery<BlockerDirectory | null>({
    queryKey: ['blocker-choices', projectId],
    // A refusal is asked again on the next visit: access may have returned.
    staleTime: (query) => (query.state.data === null ? 0 : 300_000),
    gcTime: Infinity,
    queryFn: async ({ signal }) => {
      try {
        const answer = await client.call(blockerChoicesRoute, { params: { projectId }, signal });
        if (answer.status !== 200) {
          throw unexpectedAnswer(blockerChoicesRoute.operationId, answer.status);
        }
        return answer.data;
      } catch (error) {
        if (isRefusal(error)) return null;
        throw error;
      }
    },
  });
}

/** The person's outbox and what it holds for this project. */
export function useDrafts(projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  // Paused without a signal and taken up again with one; dropped with the person's other data.
  const outbox = useQuery({
    queryKey: ['draft-outbox'],
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: () => openOutbox(client),
  });
  const drafts = useQuery({
    queryKey: ['drafts', projectId],
    enabled: outbox.data !== undefined,
    // Read from the device, so a lost signal does not stop it.
    networkMode: 'always',
    queryFn: async () =>
      (await (await openOutbox(client)).list()).filter((draft) => draft.projectId === projectId),
  });
  useEffect(
    () =>
      onDraftsChanged(() => {
        // The outbox too: it is opened again when the session passed to somebody else, and the
        // choices with it, which name the company of whoever asked.
        void queries.invalidateQueries({ queryKey: ['draft-outbox'] });
        void queries.invalidateQueries({ queryKey: ['blocker-choices'] });
        void queries.invalidateQueries({ queryKey: ['drafts'] });
      }),
    [queries],
  );
  // `undefined` until the device has been read: "nothing is waiting" is not said before that.
  return { outbox: outbox.data, drafts: drafts.data, error: outbox.error ?? drafts.error };
}
