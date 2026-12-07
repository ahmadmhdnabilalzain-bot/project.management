import { useTranslation } from 'react-i18next';
import { useAuth } from 'react-oidc-context';
import { describeError, logger } from '../../observability/logger';

export interface Session {
  /** Name to show in the UI; never logged. */
  readonly displayName: string;
  readonly signOut: () => void;
}

/** The signed-in user as the shell needs it. The only place that reads OIDC profile claims. */
export function useSession(): Session {
  const auth = useAuth();
  const { t } = useTranslation('auth');
  const profile = auth.user?.profile;
  const displayName = profile?.name ?? profile?.preferred_username ?? t('unknownUser');

  const signOut = (): void => {
    // Ends the Keycloak session too (end-session endpoint), not just the local one.
    auth.signoutRedirect().catch((error: unknown) => {
      logger.error('Sign-out failed.', { operation: 'signoutRedirect', ...describeError(error) });
    });
  };

  return { displayName, signOut };
}
