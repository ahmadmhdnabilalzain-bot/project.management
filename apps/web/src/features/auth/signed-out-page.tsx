import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { loginUrl, useAuthPlatform } from './platform';
import { clearSignInMark } from './redirect-guard';
import { sanitizeReturnTo } from './return-to';

/**
 * Where signing out, and a session that ended under an open page, lands. It never signs in by
 * itself: that would undo the sign-out.
 */
export function SignedOutPage() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage, hasSignInCards = false } = useAuthPlatform();
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const params = new URLSearchParams(search);
  useDocumentTitle(t('signedOut.title'));
  const reason = params.get('reason');
  // Whoever picks up the device types the password; the way back is checked like any other.
  const hasExpired = reason === 'expired';
  // Without cards our own page asks for the party first; a card is that choice by itself (L-080).
  const firstPage = hasSignInCards ? loginUrl(apiBasePath, '/') : '/sign-in';
  const signIn = hasExpired
    ? loginUrl(apiBasePath, sanitizeReturnTo(params.get('return_to')), { isFresh: true })
    : firstPage;

  return (
    <AuthScreen>
      <h1 className="text-2xl">{t('signedOut.title')}</h1>
      <p>
        {t(
          hasExpired
            ? 'signedOut.expired'
            : reason === 'revoked'
              ? 'signedOut.revoked'
              : 'signedOut.body',
        )}
      </p>
      {params.get('idp') === 'failed' && (
        <p
          role="alert"
          className="rounded-card border border-attention-line bg-attention-tint p-4 text-attention"
        >
          {t('signedOut.idpFailed')}
        </p>
      )}
      <Button
        className="self-start"
        onClick={() => {
          clearSignInMark(storage);
          assign(signIn);
        }}
      >
        {t('signedOut.action')}
      </Button>
    </AuthScreen>
  );
}
