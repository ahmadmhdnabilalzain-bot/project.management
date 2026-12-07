import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { buttonStyles, PageHeader } from '../components/ui';
import { useDocumentTitle } from '../shell/use-document-title';

export function NotFoundPage() {
  const { t } = useTranslation('common');
  useDocumentTitle(t('notFound.title'));
  return (
    <>
      <PageHeader title={t('notFound.title')} description={t('notFound.body')} />
      <Link to="/" className={buttonStyles('primary')}>
        {t('notFound.action')}
      </Link>
    </>
  );
}
