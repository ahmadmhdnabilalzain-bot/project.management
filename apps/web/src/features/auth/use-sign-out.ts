import { logoutRoute } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { describeError, logger } from '../../observability/logger';
import { useAuthPlatform } from './platform';

/**
 * Ends the session on the server, then leaves the app for the signed-out page. A failure keeps
 * the person signed in and says so: showing "signed out" over a live session would be a lie.
 */
export function useSignOut() {
  const client = useApiClient();
  const { assign } = useAuthPlatform();
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: async () => (await client.call(logoutRoute)).data,
    onSuccess: (data) => {
      const failed = 'idpLogout' in data && data.idpLogout === 'failed';
      assign(failed ? '/signed-out?idp=failed' : '/signed-out');
    },
    onError: (error) => {
      logger.error('Sign-out failed.', { operation: 'logout', ...describeError(error) });
    },
  });
  return {
    signOut: () => {
      mutation.mutate();
    },
    isPending: mutation.isPending,
    hasFailed: mutation.isError,
  };
}
