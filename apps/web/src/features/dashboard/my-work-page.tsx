import { useTranslation } from 'react-i18next';
import { EmptyState, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSession } from '../auth/use-session';

/**
 * Home: the "My work" inbox (spec 01, U-04). The item sources (approvals, RFIs, submittals,
 * tasks) arrive with their modules; until then the inbox is empty.
 */
export function MyWorkPage() {
  const { t } = useTranslation('dashboard');
  const { displayName } = useSession();
  useDocumentTitle(t('myWork.title'));

  return (
    <>
      <PageHeader title={t('myWork.title')} description={t('welcome', { name: displayName })} />
      <EmptyState title={t('myWork.emptyTitle')} description={t('myWork.emptyBody')} />
    </>
  );
}
