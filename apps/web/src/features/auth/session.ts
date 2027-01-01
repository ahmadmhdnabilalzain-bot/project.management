import { sessionRoute, type SessionResponse } from '@pm/contracts';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { dropPersonalCache } from '../../api/personal-cache';
import { forgetOthers } from '../../api/unsent-work';
import { sessionQueryKey } from '../../api/query-keys';

export type SignedInUser = Extract<SessionResponse, { authenticated: true }>['user'];

export type SessionState =
  | { readonly signedIn: true; readonly user: SignedInUser }
  /**
   * `revoked`: someone ended this session on purpose. `ended`: it ran out while this page was
   * using it. After either, the person signs in only when they ask to.
   */
  | { readonly signedIn: false; readonly reason: 'anonymous' | 'revoked' | 'ended' };

const FRESH_FOR_MS = 60_000;

/**
 * The apps whose person is signing out. Until the page leaves, a request still on its way comes
 * back with a `401`, and "your session ran out" must not overtake the sign-out's own way out.
 */
const leaving = new WeakSet<QueryClient>();

export function setLeaving(queryClient: QueryClient, isLeaving: boolean): void {
  if (isLeaving) leaving.add(queryClient);
  else leaving.delete(queryClient);
}

/**
 * The one reaction to a `401` from any call: ask the server again who this is. The gate then
 * acts on the answer. The session call itself is left out, because its `401` is already that
 * answer.
 */
export function createSessionLossHandler(queryClient: QueryClient) {
  return (error: ApiError): void => {
    if (error.operation === sessionRoute.operationId || leaving.has(queryClient)) return;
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

/** No session, on a page that had one: the identity provider may still remember the person. */
function noSession(before: SessionState | undefined): SessionState {
  const hadOne = before?.signedIn === true || before?.reason === 'ended';
  return { signedIn: false, reason: hadOne ? 'ended' : 'anonymous' };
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
      // Asked again while signing out, on focus for one: what is shown stays until the page leaves.
      const shown = queryClient.getQueryData<SessionState>(sessionQueryKey);
      if (leaving.has(queryClient) && shown) return shown;
      try {
        const { data, status } = await client.call(sessionRoute, { signal });
        if (status !== 200 || !('authenticated' in data) || !data.authenticated) {
          return noSession(queryClient.getQueryData<SessionState>(sessionQueryKey));
        }
        const next: SessionState = { signedIn: true, user: data.user };
        // Before the new name is shown, so the old person's data is never shown under it.
        if (isSomeoneElse(queryClient.getQueryData<SessionState>(sessionQueryKey), next)) {
          dropPersonalCache(queryClient);
        }
        forgetOthers(data.user.identityId);
        return next;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return error.code === 'SESSION_REVOKED'
            ? { signedIn: false, reason: 'revoked' }
            : noSession(queryClient.getQueryData<SessionState>(sessionQueryKey));
        }
        throw error;
      }
    },
  });
}
