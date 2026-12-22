import { loginFailedCodeSchema } from '@pm/contracts';
import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from './auth-screen';
import { loginUrl, useAuthPlatform } from './platform';
import { clearSignInMark } from './redirect-guard';
import { stepUpPage } from './step-up-return';

/**
 * Where the server sends a sign-in that failed: `/login-failed?code=...`. Only our own words for
 * a known code are shown; nothing from the address bar is ever printed (ADR-0011 D1).
 */
export function LoginFailedPage() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const parsed = loginFailedCodeSchema.safeParse(new URLSearchParams(search).get('code'));
  const code = parsed.success ? parsed.data : 'LOGIN_FAILED';
  const isStepUp = code === 'STEP_UP_NOT_SATISFIED';
  // A failed step-up is not a failed sign-in: the person may well still be signed in.
  const title = isStepUp ? t('stepUp.failedTitle') : t('error.title');
  useDocumentTitle(title);

  return (
    <AuthScreen>
      <h1 className="text-2xl">{title}</h1>
      <p role="alert">{t(`failed.${code}`)}</p>
      <p className="text-sm text-text-muted">{t('failed.reference', { code })}</p>
      <Button
        className="self-start"
        onClick={() => {
          clearSignInMark(storage);
          assign(isStepUp ? stepUpPage(storage) : loginUrl(apiBasePath, '/'));
        }}
      >
        {isStepUp ? t('stepUp.back') : t('error.retry')}
      </Button>
    </AuthScreen>
  );
}
