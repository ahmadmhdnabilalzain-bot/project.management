import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The refusals that have words of their own. */
const WORDED = [
  'SNAG_NOT_EDITABLE',
  'SNAG_NOT_OPEN',
  'SNAG_NO_CHECKER',
  'SNAG_RECTIFICATION_PHOTO_REQUIRED',
  'REFERENCE_INVALID',
  'MONEY_IN_TEXT',
  'NCR_NOT_OPEN',
  'NCR_RCA_INCOMPLETE',
  'NCR_REINSPECTION_REQUIRED',
  'NCR_BACKCHARGE_DECISION_REQUIRED',
  'NCR_CONTRACT_AMBIGUOUS',
  'NCR_HAS_CONTRACT',
  'WIR_NOT_REJECTED',
] as const;

/** Why a change was not made: the words of the server's code, and what to do if it moved on. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('defects');
  if (!error) return null;
  const isStale = error instanceof ApiError && (error.status === 409 || error.status === 412);
  const worded = WORDED.find((code) => error instanceof ApiError && error.code === code);
  const general = isStale ? 'problem.stale' : 'problem.other';
  return (
    <ErrorState
      title={t('problem.title')}
      description={t(worded ? `problem.${worded}` : general)}
      error={error}
      headingLevel={3}
    />
  );
}
