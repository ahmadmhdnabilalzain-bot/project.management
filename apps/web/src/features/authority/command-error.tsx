import { AUTHORITY_PROBLEM_CODES, PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The refusals that have words of their own. */
const WORDED = [
  AUTHORITY_PROBLEM_CODES.uploaderNotResponsibleParty,
  AUTHORITY_PROBLEM_CODES.duplicateAuthorityReference,
  AUTHORITY_PROBLEM_CODES.requirementNotOpen,
  AUTHORITY_PROBLEM_CODES.obtainedByNotAllowed,
  AUTHORITY_PROBLEM_CODES.authorityActionsOpen,
  AUTHORITY_PROBLEM_CODES.reinspectionNotAllowed,
  AUTHORITY_PROBLEM_CODES.authorityPenaltyRescinded,
  QUALITY_PROBLEM_CODES.authorityInspectionNotOpen,
  QUALITY_PROBLEM_CODES.authorityActionNotOpen,
  PROBLEM_CODES.moneyInText,
  PROBLEM_CODES.referenceInvalid,
] as const;

/** Why a change was not made: the words of the server's code, and what to do if it moved on. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('authority');
  if (!error) return null;
  const api = error instanceof ApiError ? error : undefined;
  const worded = WORDED.find((code) => api?.code === code);
  const general = api?.status === 409 || api?.status === 412 ? 'stale' : 'failedBody';
  return (
    <ErrorState
      title={t('failed')}
      description={t(worded ? `problem.${worded}` : general)}
      error={error}
      headingLevel={3}
    />
  );
}
