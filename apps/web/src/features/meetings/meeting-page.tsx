import { meetingInvitationRoute, type MeetingPageResponse } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, buttonStyles, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useAuthPlatform } from '../auth/platform';
import { useSignedInUser } from '../auth/session-context';
import { AgendaCard } from './agenda-card';
import { InvitedCard } from './invited-card';
import { MeetingActionButton, MeetingActions } from './meeting-actions';
import { useMeeting } from './meeting-queries';
import { MeetingStatusBadge, useCompanyName, useLocalTitle } from './meeting-text';
import { MEETINGS_PATH, MINUTES_PATH, SERIES_PATH } from './paths';

/** One meeting: when and where, what will be discussed, who is asked, and what may be done. */
export function MeetingPage() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const { meetingId = '' }: { meetingId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useMeeting(user, projectId, meetingId);

  if (data) return <Meeting projectId={projectId} meeting={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return <ErrorState title={t('errorTitle')} error={error} onRetry={() => void refetch()} />;
  }
  return <Skeleton />;
}

/** The address of the calendar file, which the browser downloads with its session cookie. */
function calendarUrl(base: string, projectId: string, meetingId: string): string {
  return `${base}${meetingInvitationRoute.path
    .replace('{projectId}', projectId)
    .replace('{meetingId}', meetingId)}`;
}

function Meeting({
  projectId,
  meeting,
}: {
  readonly projectId: string;
  readonly meeting: MeetingPageResponse;
}) {
  const { t } = useTranslation('meetings');
  const format = useFormatters();
  const titleOf = useLocalTitle();
  const companyName = useCompanyName();
  const { apiBasePath } = useAuthPlatform();
  const title = titleOf(meeting);
  useDocumentTitle(title);
  const at = new Date(meeting.scheduledAt);
  const day = format.dateParts(at, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('title'), to: MEETINGS_PATH.replace('$projectId', projectId) },
          { label: meeting.ref },
        ]}
        subtitle={
          <div>
            <MeetingStatusBadge status={meeting.status} />
          </div>
        }
        actions={<MeetingActions projectId={projectId} meeting={meeting} />}
      />
      {meeting.cancelReason && (
        <p className="mb-4 rounded-card border border-critical-line bg-critical-tint p-3">
          <bdi>{t('cancelledBecause', { reason: meeting.cancelReason })}</bdi>
        </p>
      )}
      <dl className="mb-4 grid gap-4 rounded-card border border-card-line bg-surface p-4 sm:grid-cols-3 md:px-6">
        <div>
          <dt className="text-sm text-text-muted">{t('when')}</dt>
          <dd className="font-medium">{day}</dd>
          <dd>
            {format.time(at)} <span className="text-sm text-text-muted">{t('timeZone')}</span>
          </dd>
          {meeting.nonWorkingDay && meeting.status !== 'cancelled' && (
            <dd className="mt-1">
              <Badge tone="warning">{t(meeting.needsMove ? 'needsMove' : 'dayOff')}</Badge>
            </dd>
          )}
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t('where')}</dt>
          <dd className="font-medium">
            <bdi>{meeting.venueText ?? t('noVenue')}</bdi>
          </dd>
          {meeting.onlineLink && (
            <dd>
              <a
                href={meeting.onlineLink}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-h-6 items-center text-accent-text underline"
              >
                {t('online')}
              </a>
            </dd>
          )}
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t('chair')}</dt>
          <dd className="font-medium">
            <bdi>{companyName(meeting.chairName)}</bdi>
          </dd>
        </div>
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <AgendaCard projectId={projectId} meeting={meeting} />
          <InvitedCard key={meeting.id} projectId={projectId} meeting={meeting} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {meeting.status !== 'cancelled' && (
            <a
              href={calendarUrl(apiBasePath, projectId, meeting.id)}
              className={buttonStyles('secondary')}
              download
            >
              {t('addToCalendar')}
            </a>
          )}
          {(meeting.status === 'in_progress' || meeting.status === 'held') && (
            <Link
              to={MINUTES_PATH}
              params={{ projectId, meetingId: meeting.id }}
              className={buttonStyles('secondary')}
            >
              {t('minutes.open')}
            </Link>
          )}
          <Card title={t('series')}>
            <p className="mb-2">
              {t(meeting.seriesStatus === 'ended' ? 'seriesEnded' : 'seriesActive')}
            </p>
            <Link
              to={SERIES_PATH}
              params={{ projectId, seriesId: meeting.seriesId }}
              className="inline-flex min-h-11 items-center text-accent-text underline"
            >
              {t('seeSeries')}
            </Link>
            {meeting.actions.includes('endSeries') && (
              <div className="mt-3 border-t border-divider pt-3">
                <MeetingActionButton
                  projectId={projectId}
                  meeting={meeting}
                  action="endSeries"
                  variant="danger"
                />
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
