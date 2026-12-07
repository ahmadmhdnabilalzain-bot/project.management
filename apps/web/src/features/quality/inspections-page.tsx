import { useTranslation } from 'react-i18next';
import { EmptyState, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';

/** The inspection list. Empty until the quality module ships its first slice (design 04, S2). */
export function InspectionsPage() {
  const { t } = useTranslation('quality');
  useDocumentTitle(t('inspections.title'));

  return (
    <>
      <PageHeader title={t('inspections.title')} description={t('inspections.description')} />
      <EmptyState title={t('inspections.emptyTitle')} description={t('inspections.emptyBody')} />
    </>
  );
}
