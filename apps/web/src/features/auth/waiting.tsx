import { useTranslation } from 'react-i18next';
import { AuthScreen } from './auth-screen';

/** The screen between two screens: the browser is reading the session or already on its way. */
export function Waiting({ message }: { readonly message: 'signingIn' | 'redirecting' }) {
  const { t } = useTranslation('auth');
  return (
    <AuthScreen>
      <p role="status" className="text-text-muted">
        {t(message)}
      </p>
    </AuthScreen>
  );
}
