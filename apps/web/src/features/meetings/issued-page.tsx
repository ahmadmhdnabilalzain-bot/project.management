import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { IssuedMinutes } from './issued-minutes';
import { useLocalTitle } from './meeting-text';
import { useIssuedMinutes } from './minutes-queries';
import { MEETINGS_PATH } from './paths';

/** Issued minutes by their own id: the way in for a company that has no meeting to open. */
export function IssuedMinutesPage() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const { minutesId = '' }: { minutesId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const format = useFormatters();
  const titleOf = useLocalTitle();
  const { data, error, refetch } = useIssuedMinutes(user, projectId, minutesId);
  useDocumentTitle(t('minutes.title'));

  if (!data) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
      return <NotFoundPage />;
    }
    if (error) {
      return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
    }
    return <Skeleton />;
  }

  return (
    <>
      <PageHeader
        title={t('minutes.title')}
        breadcrumbs={[
          { label: t('title'), to: MEETINGS_PATH.replace('$projectId', projectId) },
          { label: data.meetingRef },
        ]}
        subtitle={
          <p className="text-text-muted">
            <bdi>{titleOf(data)}</bdi>
            {' · '}
            {t('minutes.held', { date: format.date(new Date(data.heldOn)) })}
          </p>
        }
      />
      <div className="max-w-3xl">
        <IssuedMinutes projectId={projectId} minutes={data} />
      </div>
    </>
  );
}
