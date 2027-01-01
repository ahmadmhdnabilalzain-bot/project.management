import { useTranslation } from 'react-i18next';
import { Button, PersonIcon } from '../components/ui';
import { useDeploymentProfile } from '../config/deployment-profile';
import { useSignOut } from '../features/auth/use-sign-out';

/**
 * In a demo, whoever shows it changes sides often: one click from any page ends this session and,
 * behind the demo's edge, lands on the page where the next person is chosen. No other installation
 * has this button; there, signing out is in the account menu.
 */
export function SwitchPerson() {
  const profile = useDeploymentProfile();
  return profile === 'demo' ? <SwitchButton /> : null;
}

function SwitchButton() {
  const { t } = useTranslation(['shell', 'auth']);
  const { signOut, isPending, hasFailed } = useSignOut();
  return (
    <>
      {hasFailed && (
        <span role="alert" className="text-sm text-critical">
          {t('signOutFailed', { ns: 'auth' })}
        </span>
      )}
      <Button variant="secondary" size="sm" isLoading={isPending} onClick={signOut}>
        <PersonIcon />
        {/* On a phone the icon alone shows; the words stay its name. */}
        <span className="max-md:sr-only">{t('switchPerson')}</span>
      </Button>
    </>
  );
}
