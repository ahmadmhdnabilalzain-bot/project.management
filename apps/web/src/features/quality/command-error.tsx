import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** Why a change was not made: the words of the server's code, and what to do if it moved on. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('quality');
  if (!error) return null;
  const isStale = error instanceof ApiError && (error.status === 409 || error.status === 412);
  return (
    <ErrorState
      title={t('inspection.failed')}
      description={t(isStale ? 'inspection.stale' : 'inspection.failedBody')}
      error={error}
      headingLevel={3}
    />
  );
}
