import { useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth, useAutoSignin } from 'react-oidc-context';
import { describeError, logger } from '../../observability/logger';
import { sanitizeReturnTo, type ReturnToState } from './return-to';
import { useEffect } from 'react';

/**
 * Renders its children only for a signed-in user. Anyone else is sent to Keycloak
 * and brought back to the page they asked for (`returnTo`, restored by the
 * provider's `onSigninCallback`).
 */
export function AuthGate({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation('auth');
  const location = useRouterState({ select: (state) => state.location.href });
  const returnTo: ReturnToState = { returnTo: sanitizeReturnTo(location) };
  const { isAuthenticated, isLoading, error } = useAutoSignin({ signinArgs: { state: returnTo } });
  const auth = useAuth();

  useEffect(() => {
    if (error) logger.error('Sign-in failed.', { operation: 'signin', ...describeError(error) });
  }, [error]);

  if (isAuthenticated) return <>{children}</>;

  if (error) {
    return (
      <main className="mx-auto flex max-w-md flex-col gap-4 p-8" id="main-content" tabIndex={-1}>
        <h1 className="text-2xl font-semibold">{t('error.title')}</h1>
        <p role="alert">{t('error.body')}</p>
        <button
          type="button"
          className="self-start rounded-md bg-brand-700 px-4 py-2 text-white"
          onClick={() => void auth.signinRedirect({ state: returnTo })}
        >
          {t('error.retry')}
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-md p-8" id="main-content" tabIndex={-1}>
      <p role="status">{isLoading ? t('signingIn') : t('redirecting')}</p>
    </main>
  );
}
