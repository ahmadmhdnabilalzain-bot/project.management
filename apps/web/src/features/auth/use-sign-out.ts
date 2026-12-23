import { logoutRoute } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import { forgetUnsent, sendUnsent } from '../../api/unsent-work';
import { describeError, logger } from '../../observability/logger';
import { useAuthPlatform } from './platform';

/**
 * Ends the session on the server, then leaves the app for the signed-out page. A failure keeps
 * the person signed in and says so: showing "signed out" over a live session would be a lie.
 */
export function useSignOut() {
  const client = useApiClient();
  const { assign } = useAuthPlatform();
  const { t } = useTranslation('auth');
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      // While the session is still there, and only then, what is begun can be sent.
      if (!(await sendUnsent()) && !window.confirm(t('signOutUnsent'))) return undefined;
      return (await client.call(logoutRoute)).data;
    },
    onSuccess: (data) => {
      if (!data) return;
      forgetUnsent();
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
