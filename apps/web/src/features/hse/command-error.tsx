import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The refusals of a permit that have words of their own. */
const WORDED = [
  'PTW_LEAD_TIME_NOT_MET',
  'PTW_NOT_EDITABLE',
  'PTW_PREREQUISITE_UNMET',
  'PTW_TEAM_INDUCTION_INVALID',
  'PTW_CONFLICT_ACK_REQUIRED',
  'PTW_STOP_STANDS',
  'PTW_VALIDITY_EXCEEDED',
  'PTW_TOTAL_VALIDITY_EXCEEDED',
  'PTW_NOT_RENEWAL_DUE',
  'PTW_RENEWAL_NOT_REQUESTED',
  'PTW_PAST_VALIDITY',
  'PTW_NOT_ACTIVE',
  'PTW_NOT_SUSPENDED',
  'PTW_NOT_ISSUED',
  'PERSONAL_IDENTIFIER_IN_TEXT',
] as const;

/** Why a change was not made: the words of the server's code, and what to do if it moved on. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('hse');
  if (!error) return null;
  const isStale = error instanceof ApiError && (error.status === 409 || error.status === 412);
  const worded = WORDED.find((code) => error instanceof ApiError && error.code === code);
  const general = isStale ? 'permit.stale' : 'permit.failedBody';
  return (
    <ErrorState
      title={t('permit.failed')}
      description={t(worded ? `permit.problem.${worded}` : general)}
      error={error}
      headingLevel={3}
    />
  );
}
