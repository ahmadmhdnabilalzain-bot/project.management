import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { EmptyState, PageHeader } from '../../components/ui';

export const isRefused = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403;

/** For a person whose role does not include deliveries: said once, with nothing to retry. */
export function NoAccess() {
  const { t } = useTranslation('deliveries');
  return (
    <>
      <PageHeader title={t('title')} />
      <EmptyState headingLevel={2} title={t('noAccessTitle')} description={t('noAccessBody')} />
    </>
  );
}
