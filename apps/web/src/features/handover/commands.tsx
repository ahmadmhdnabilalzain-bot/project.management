import { PROBLEM_CODES } from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ApiClient } from '../../api/client';
import { useApiClient } from '../../api/api-client-context';
import { useOperationKey } from '../../api/use-operation-key';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { handoverKey } from './queries';

/** `key` makes one idempotency key for each thing asked: asking again sends the same. */
export type Send = (
  client: ApiClient,
  key: (what: readonly unknown[]) => string,
) => Promise<unknown>;

/** One change to the handover. Whatever it answers, what the page shows is read again. */
export function useCommand(projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const key = useOperationKey();
  const scope = useSignedInUser();
  return useMutation({
    mutationFn: async (send: Send) => send(client, key),
    onSettled: () => queries.invalidateQueries({ queryKey: handoverKey(scope, projectId) }),
  });
}

/** Why a change was refused, or that nobody knows whether it was made. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('handover');
  if (error === null) return null;
  const refused =
    error instanceof ApiError &&
    !isTransient(error) &&
    error.code !== PROBLEM_CODES.idempotencyInProgress;
  const isStale = error instanceof ApiError && error.code === PROBLEM_CODES.staleVersion;
  return (
    <ErrorState
      title={t(refused ? 'commandFailed' : 'unconfirmed')}
      description={t(isStale ? 'overtaken' : refused ? 'refused' : 'unconfirmedBody')}
      error={error}
      headingLevel={3}
    />
  );
}
