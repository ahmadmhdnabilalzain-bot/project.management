import { PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/**
 * Whether the server said no. Anything else (no answer, a failure on its side) leaves open
 * whether the change was made.
 */
function isRefused(error: unknown): boolean {
  if (!(error instanceof ApiError) || isTransient(error)) return false;
  if (error.code === PROBLEM_CODES.idempotencyInProgress) return false;
  return error.status !== undefined && error.status >= 400;
}

/** Someone else moved the record on since the person read it. */
export const isOvertaken = (error: unknown): boolean =>
  error instanceof ApiError &&
  (error.code === PROBLEM_CODES.staleVersion || error.code === PROBLEM_CODES.conflict);

/** Why a change was not made, in the reader's words; the problem code's words come with it. */
export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('blockers');
  return isRefused(error) ? (
    <ErrorState title={t('dialog.failed')} description="" error={error} headingLevel={3} />
  ) : (
    <ErrorState
      title={t('dialog.unconfirmed')}
      description={t('dialog.unconfirmedBody')}
      error={error}
      headingLevel={3}
    />
  );
}
