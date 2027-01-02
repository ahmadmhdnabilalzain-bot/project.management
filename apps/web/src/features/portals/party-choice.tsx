import { useTranslation } from 'react-i18next';
import { ChoiceButton } from '../../components/ui';
import picture from '../../pictures/tower.webp';
import { AuthScreen } from '../auth/auth-screen';
import { usePageHeading } from '../auth/use-page-heading';
import { PORTALS, type Portal } from './portal';

/** The three parties of a project, each with what that party does here. */
export function PartyChoice({ onPick }: { readonly onPick: (portal: Portal) => void }) {
  const { t } = useTranslation('auth');
  const heading = usePageHeading(t('portal.title'));
  return (
    <AuthScreen picture={picture}>
      <h1 ref={heading} tabIndex={-1} className="text-2xl focus:outline-none">
        {t('portal.title')}
      </h1>
      <p className="text-text-muted">{t('portal.body')}</p>
      <ul className="flex flex-col gap-3">
        {PORTALS.map((portal) => (
          <li key={portal}>
            <ChoiceButton
              // Named after the party alone; what it does here is the description.
              aria-labelledby={`portal-${portal}`}
              aria-describedby={`portal-${portal}-does`}
              onClick={() => {
                onPick(portal);
              }}
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span id={`portal-${portal}`} className="text-lg">
                  {t(`portal.${portal}`)}
                </span>
                <span id={`portal-${portal}-does`} className="text-sm font-normal text-text-muted">
                  {t(`portal.does.${portal}`)}
                </span>
              </span>
            </ChoiceButton>
          </li>
        ))}
      </ul>
    </AuthScreen>
  );
}
