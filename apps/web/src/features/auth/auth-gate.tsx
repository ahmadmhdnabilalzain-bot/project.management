import { useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth, useAutoSignin } from 'react-oidc-context';
import { PRODUCT_DESCRIPTOR } from '../../brand';
import { Button, Wordmark } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';
import { describeError, logger } from '../../observability/logger';
import { sanitizeReturnTo, type ReturnToState } from './return-to';
import { useEffect } from 'react';

/** The wordmark with the product descriptor beside it, above the sign-in messages. */
function BrandHeader({ descriptor }: { readonly descriptor: string }) {
  return (
    <div className="flex items-center gap-3">
      <Wordmark className="h-6" />
      <span className="border-s border-divider-strong ps-3 text-sm text-text-muted">
        {descriptor}
      </span>
    </div>
  );
}

/**
 * Renders its children only for a signed-in user. Anyone else is sent to Keycloak
 * and brought back to the page they asked for (`returnTo`, restored by the
 * provider's `onSigninCallback`).
 */
export function AuthGate({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation('auth');
  const language = useLanguage();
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
        <BrandHeader descriptor={PRODUCT_DESCRIPTOR[language]} />
        <h1 className="text-2xl">{t('error.title')}</h1>
        <p role="alert">{t('error.body')}</p>
        <Button
          className="self-start"
          onClick={() => void auth.signinRedirect({ state: returnTo })}
        >
          {t('error.retry')}
        </Button>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-8" id="main-content" tabIndex={-1}>
      <BrandHeader descriptor={PRODUCT_DESCRIPTOR[language]} />
      <p role="status" className="text-text-muted">
        {isLoading ? t('signingIn') : t('redirecting')}
      </p>
    </main>
  );
}
