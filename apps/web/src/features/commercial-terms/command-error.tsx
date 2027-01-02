import { PROBLEM_CODES } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/** The server said no. Anything else leaves open whether the change was made. */
const isRefused = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  !isTransient(error) &&
  error.code !== PROBLEM_CODES.idempotencyInProgress &&
  error.status !== undefined &&
  error.status >= 400;

/** The record moved on: asking again with what the form started from cannot succeed. */
export const isOvertaken = (error: unknown): boolean =>
  isRefused(error) && error.code === PROBLEM_CODES.staleVersion;

export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('commercial-terms');
  const words = !isRefused(error)
    ? { title: t('command.unconfirmed'), body: t('command.unconfirmedBody') }
    : {
        title: t('command.failed'),
        body: t(isOvertaken(error) ? 'command.overtaken' : 'command.refused'),
      };
  return <ErrorState title={words.title} description={words.body} error={error} headingLevel={3} />;
}
