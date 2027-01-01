import { useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ChoiceButton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { AuthScreen } from '../auth/auth-screen';
import { loginUrl, useAuthPlatform } from '../auth/platform';
import { markSentToSignIn } from '../auth/redirect-guard';
import { sanitizeReturnTo } from '../auth/return-to';
import { PORTALS } from './portal';
import { keepPortalChoice } from './portal-choice';

/**
 * Where a person without a session lands: the party first, then the user name and password at the
 * sign-in service (L-061). The pick only sets the destination; the account decides the rights.
 */
export function SignInPage() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage } = useAuthPlatform();
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const returnTo = sanitizeReturnTo(new URLSearchParams(search).get('return_to') ?? '/');
  useDocumentTitle(t('portal.title'));

  return (
    <AuthScreen>
      <h1 className="text-2xl">{t('portal.title')}</h1>
      <p className="text-text-muted">{t('portal.body')}</p>
      <ul className="flex flex-col gap-2">
        {PORTALS.map((portal) => (
          <li key={portal}>
            <ChoiceButton
              onClick={() => {
                keepPortalChoice(storage, portal);
                // From here the browser is on its way: back without a session is a loop.
                markSentToSignIn(storage, Date.now());
                assign(loginUrl(apiBasePath, returnTo));
              }}
            >
              {t(`portal.${portal}`)}
            </ChoiceButton>
          </li>
        ))}
      </ul>
    </AuthScreen>
  );
}
