import { sessionRoute, type SessionResponse } from '@pm/contracts';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { dropPersonalCache } from '../../api/personal-cache';
import { sessionQueryKey } from '../../api/query-keys';

export type SignedInUser = Extract<SessionResponse, { authenticated: true }>['user'];

export type SessionState =
  | { readonly signedIn: true; readonly user: SignedInUser }
  /** `revoked` means someone ended this session on purpose: do not sign straight back in. */
  | { readonly signedIn: false; readonly reason: 'anonymous' | 'revoked' };

const FRESH_FOR_MS = 60_000;

/**
 * The one reaction to a `401` from any call: ask the server again who this is. The gate then
 * sends the person to sign in and back to the page they were on. The session call itself is left
 * out, because its `401` is already that answer.
 */
export function createSessionLossHandler(queryClient: QueryClient) {
  return (error: ApiError): void => {
    if (error.operation === sessionRoute.operationId) return;
    void queryClient.invalidateQueries({ queryKey: sessionQueryKey }, { cancelRefetch: false });
  };
}

/** Another person, or another company, than the last answer: nothing cached belongs to them. */
function isSomeoneElse(before: SessionState | undefined, now: SessionState): boolean {
  if (!before?.signedIn || !now.signedIn) return false;
  return (
    before.user.identityId !== now.user.identityId ||
    before.user.organisationId !== now.user.organisationId
  );
}

/**
 * The server's answer to "who is this". A 401 is an answer too ("no session"), not an error:
 * resolving it as data is what lets a session that ends mid-use replace the signed-in one.
 */
export function useSessionQuery() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: sessionQueryKey,
    staleTime: FRESH_FOR_MS,
    // Another tab may have signed someone else in, or changed the company, a second ago.
    refetchOnWindowFocus: 'always',
    networkMode: 'always',
    queryFn: async ({ signal }): Promise<SessionState> => {
      try {
        const { data, status } = await client.call(sessionRoute, { signal });
        if (status !== 200 || !('authenticated' in data) || !data.authenticated) {
          return { signedIn: false, reason: 'anonymous' };
        }
        const next: SessionState = { signedIn: true, user: data.user };
        // Before the new name is shown, so the old person's data is never shown under it.
        if (isSomeoneElse(queryClient.getQueryData<SessionState>(sessionQueryKey), next)) {
          dropPersonalCache(queryClient);
        }
        return next;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          const revoked = error.code === 'SESSION_REVOKED';
          return { signedIn: false, reason: revoked ? 'revoked' : 'anonymous' };
        }
        throw error;
      }
    },
  });
}
