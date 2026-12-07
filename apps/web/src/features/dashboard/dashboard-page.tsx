import { useTranslation } from 'react-i18next';
import { useSession } from '../auth/use-session';
import { useDocumentTitle } from '../../shell/use-document-title';

export function DashboardPage() {
  const { t } = useTranslation('dashboard');
  const { displayName } = useSession();
  useDocumentTitle(t('title'));

  return (
    <section aria-labelledby="dashboard-title" className="flex flex-col gap-4">
      <h1 id="dashboard-title" className="text-2xl font-semibold">
        {t('title')}
      </h1>
      <p className="text-lg">{t('welcome', { name: displayName })}</p>
      <p className="text-ink-muted">{t('placeholder')}</p>
    </section>
  );
}
