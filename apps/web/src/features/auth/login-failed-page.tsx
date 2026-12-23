import { loginFailedCodeSchema } from '@pm/contracts';
import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { loginUrl, useAuthPlatform } from './platform';
import { clearSignInMark } from './redirect-guard';
import { minutesToWait } from './step-up-address';

/**
 * Where the server sends a sign-in that failed: `/login-failed?code=...`. Only our own words for
 * a known code are shown; nothing from the address bar is ever printed (ADR-0011 D1).
 */
export function LoginFailedPage() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const query = new URLSearchParams(search);
  const parsed = loginFailedCodeSchema.safeParse(query.get('code'));
  const code = parsed.success ? parsed.data : 'LOGIN_FAILED';
  useDocumentTitle(t('error.title'));

  return (
    <AuthScreen>
      <h1 className="text-2xl">{t('error.title')}</h1>
      <p role="alert">{t(`failed.${code}`, { count: minutesToWait(query) })}</p>
      <p className="text-sm text-text-muted">{t('failed.reference', { code })}</p>
      {/* An ordinary sign-in cannot help a person who is not linked yet: the link can. */}
      {code !== 'INVITATION_INVALID' && (
        <Button
          className="self-start"
          onClick={() => {
            clearSignInMark(storage);
            assign(loginUrl(apiBasePath, '/'));
          }}
        >
          {t('error.retry')}
        </Button>
      )}
    </AuthScreen>
  );
}
