import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { loginUrl, useAuthPlatform } from './platform';
import { clearSignInMark } from './redirect-guard';

/** Where signing out lands. It never signs in by itself: that would undo the sign-out. */
export function SignedOutPage() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const params = new URLSearchParams(search);
  useDocumentTitle(t('signedOut.title'));

  return (
    <AuthScreen>
      <h1 className="text-2xl">{t('signedOut.title')}</h1>
      <p>{t(params.get('reason') === 'revoked' ? 'signedOut.revoked' : 'signedOut.body')}</p>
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
          assign(loginUrl(apiBasePath, '/'));
        }}
      >
        {t('signedOut.action')}
      </Button>
    </AuthScreen>
  );
}
