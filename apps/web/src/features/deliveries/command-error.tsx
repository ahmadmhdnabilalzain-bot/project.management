import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** Why a change was not made. The refusals of the log have their words with the server's codes. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('deliveries');
  if (!error) return null;
  const isStale = error instanceof ApiError && error.code === 'STALE_VERSION';
  return (
    <ErrorState
      title={t('failed')}
      {...(isStale ? { description: t('stale') } : {})}
      error={error}
      headingLevel={3}
    />
  );
}
