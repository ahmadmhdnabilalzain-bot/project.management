import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The refusals of a report that have words of their own. */
const WORDED = ['PERSONAL_IDENTIFIER_IN_TEXT', 'INCIDENT_OCCURRED_IN_FUTURE'] as const;

/** Why a report was not sent: the words of the server's code, else what to do. */
export function ReportError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('incidents');
  if (!error) return null;
  const worded = WORDED.find((code) => error instanceof ApiError && error.code === code);
  return (
    <ErrorState
      title={t('form.failed')}
      description={t(worded ? `problem.${worded}` : 'form.failedBody')}
      error={error}
      headingLevel={3}
    />
  );
}
