import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { buttonStyles, PageHeader } from '../components/ui';
import { useDocumentTitle } from '../shell/use-document-title';

/** A deep link into a module this installation has switched off (L-059). */
export function ModuleOffPage() {
  const { t } = useTranslation('common');
  useDocumentTitle(t('moduleOff.title'));
  return (
    <>
      <PageHeader title={t('moduleOff.title')} description={t('moduleOff.body')} />
      <Link to="/" className={buttonStyles('primary')}>
        {t('notFound.action')}
      </Link>
    </>
  );
}
