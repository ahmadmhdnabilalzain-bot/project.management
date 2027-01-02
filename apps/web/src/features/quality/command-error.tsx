import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState } from '../../components/ui';

/** The refusals of an inspection that have words of their own, kept with this lazy namespace. */
const WORDED = [
  'CHECKLIST_INCOMPLETE',
  'SLOT_INVALID',
  'INSPECTION_NOT_BOOKABLE',
  'INSPECTION_NOT_EDITABLE',
  'WIR_ALREADY_DECIDED',
  'OPEN_COMMENT_ACTIONS',
  'MIR_MAS_MISMATCH',
  'MIR_MAS_NOT_APPROVED',
] as const;

/** Why a change was not made: the words of the server's code, and what to do if it moved on. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('quality');
  if (!error) return null;
  const isStale = error instanceof ApiError && (error.status === 409 || error.status === 412);
  const worded = WORDED.find((code) => error instanceof ApiError && error.code === code);
  const general = isStale ? 'inspection.stale' : 'inspection.failedBody';
  return (
    <ErrorState
      title={t('inspection.failed')}
      description={t(worded ? `inspection.problem.${worded}` : general)}
      error={error}
      headingLevel={3}
    />
  );
}
