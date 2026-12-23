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

/** The meeting moved on: asking again cannot succeed. */
export const isOvertaken = (error: unknown): boolean =>
  error instanceof ApiError && error.code === PROBLEM_CODES.staleVersion;

/** Why a change was refused, in the reader's words. */
export function CommandError({
  error,
  overtaken,
}: {
  readonly error: unknown;
  /** What to do when the meeting moved on, where there is no dialog to close. */
  readonly overtaken?: string;
}) {
  const { t } = useTranslation('meetings');
  const refused = isRefused(error);
  return (
    <ErrorState
      title={t(refused ? 'commandFailed' : 'unconfirmed')}
      description={
        refused && isOvertaken(error)
          ? (overtaken ?? t('overtaken'))
          : t(refused ? 'refused' : 'unconfirmedBody')
      }
      error={error}
      headingLevel={3}
    />
  );
}
