import { useTranslation } from 'react-i18next';
import { EmptyState, PageHeader } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';

/** The document register. Empty until the document-control module ships its first slice (design 02, DC-1). */
export function RegisterPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('register.title'));

  return (
    <>
      <PageHeader title={t('register.title')} description={t('register.description')} />
      <EmptyState title={t('register.emptyTitle')} description={t('register.emptyBody')} />
    </>
  );
}
