import { useTranslation } from 'react-i18next';
import { PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { UpdatesPanel } from '../notifications/updates-panel';
import { useSession } from '../auth/use-session';

/**
 * Home: "My work" (spec 01, U-04). It holds the updates; the list of what waits for the person
 * joins them with the work-item routes (ADR-0015 D2).
 */
export function MyWorkPage() {
  const { t } = useTranslation('dashboard');
  const { displayName } = useSession();
  useDocumentTitle(t('myWork.title'));

  return (
    <>
      <PageHeader title={t('myWork.title')} description={t('welcome', { name: displayName })} />
      <UpdatesPanel />
    </>
  );
}
