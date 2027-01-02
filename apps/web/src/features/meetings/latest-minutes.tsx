import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Card, ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useLocalTitle } from './meeting-text';
import { useLatestMinutes } from './minutes-queries';
import { ISSUED_MINUTES_PATH } from './paths';

/**
 * The latest minutes this company was given, also when it was not invited to the meeting and so
 * finds nothing of it on the schedule. Nothing to show is nothing on the page.
 */
export function LatestMinutes() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const format = useFormatters();
  const titleOf = useLocalTitle();
  const { data, error, refetch } = useLatestMinutes(user, projectId);

  // A role that may not read minutes has nothing to be told about them.
  if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
  if (error && !data) {
    return (
      <ErrorState
        title={t('errorTitle')}
        error={error}
        onRetry={() => void refetch()}
        className="mb-4"
      />
    );
  }
  const latest = data?.latest;
  if (!latest) return null;

  return (
    <Card title={t('minutes.latest')} className="mb-4">
      <p className="font-medium">
        <bdi>{titleOf(latest)}</bdi>
      </p>
      <p className="text-sm text-text-muted">
        <bdi>{latest.meetingRef}</bdi>
        {' · '}
        {t('minutes.held', { date: format.date(new Date(latest.heldOn)) })}
      </p>
      <Link
        to={ISSUED_MINUTES_PATH}
        params={{ projectId, minutesId: latest.id }}
        className="inline-flex min-h-11 items-center text-accent-text underline"
      >
        {t('minutes.latestRead')}
      </Link>
    </Card>
  );
}
