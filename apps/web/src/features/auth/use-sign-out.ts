import { logoutRoute } from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import { forgetUnsent, sendUnsent } from '../../api/unsent-work';
import { describeError, logger } from '../../observability/logger';
import { removeAllDrafts } from '../submittals/signing/draft-storage';
import { useAuthPlatform } from './platform';
import { setLeaving } from './session';

/** Drafts written without a signal. If they cannot be read, none is removed: they stay sealed. */
async function draftsOnDevice(client: ApiClient) {
  try {
    const { leftOnDevice } = await import('../blockers/offline/session');
    return await leftOnDevice(client);
  } catch (error) {
    logger.warn('The kept drafts could not be read.', describeError(error));
    return { count: 0, remove: () => Promise.resolve() };
  }
}

/**
 * Ends the session on the server, then leaves the app for the signed-out page. A failure keeps
 * the person signed in and says so: showing "signed out" over a live session would be a lie.
 */
export function useSignOut() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { assign, storage } = useAuthPlatform();
  const { t } = useTranslation('auth');
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      // While the session is still there, and only then, what is begun can be sent.
      if (!(await sendUnsent()) && !window.confirm(t('signOutUnsent'))) return undefined;
      const drafts = await draftsOnDevice(client);
      if (drafts.count > 0 && !window.confirm(t('signOutDrafts', { count: drafts.count }))) {
        return undefined;
      }
      // From here on the session is meant to be gone.
      setLeaving(queryClient, true);
      const { data } = await client.call(logoutRoute);
      await drafts.remove();
      return data;
    },
    onSuccess: (data) => {
      if (!data) return;
      forgetUnsent();
      // What was typed and not sent leaves with the person.
      removeAllDrafts(storage);
      const failed = 'idpLogout' in data && data.idpLogout === 'failed';
      assign(failed ? '/signed-out?idp=failed' : '/signed-out');
    },
    onError: (error) => {
      setLeaving(queryClient, false);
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
