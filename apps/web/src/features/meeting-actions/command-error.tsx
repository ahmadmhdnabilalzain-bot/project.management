import { PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/** Whether the server said no, rather than the answer being lost on the way. */
function isRefused(error: unknown): boolean {
  if (!(error instanceof ApiError) || isTransient(error)) return false;
  if (error.code === PROBLEM_CODES.idempotencyInProgress) return false;
  return error.status !== undefined && error.status >= 400;
}

/** Someone else moved the action on since the person read it. */
export const isOvertaken = (error: unknown): boolean =>
  error instanceof ApiError && error.code === PROBLEM_CODES.staleVersion;

/** Why a change was not made, in the reader's words; the problem code's words come with it. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('meeting-actions');
  const refused = isRefused(error);
  return (
    <ErrorState
      title={t(refused ? 'dialog.failed' : 'dialog.unconfirmed')}
      description={refused ? '' : t('dialog.unconfirmedBody')}
      error={error}
      headingLevel={3}
    />
  );
}
