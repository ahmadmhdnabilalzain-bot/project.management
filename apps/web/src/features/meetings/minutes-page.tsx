import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { NotFoundPage } from '../../routes/not-found-page';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useMeeting } from './meeting-queries';
import { useLocalTitle } from './meeting-text';
import { ActionList, IssuedMinutes } from './issued-minutes';
import { MinutesDraft } from './minutes-draft';
import { useMinutes, useMinutesChange } from './minutes-queries';
import { ACTIONS_PATH, MEETING_PATH, MEETINGS_PATH } from './paths';

/** The minutes of one meeting: the draft of whoever writes them, or what was issued. */
export function MinutesPage() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const { meetingId = '' }: { meetingId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useMinutes(user, projectId, meetingId);
  const change = useMinutesChange(user, projectId, meetingId);
  const { data: meeting } = useMeeting(user, projectId, meetingId);
  const titleOf = useLocalTitle();
  const format = useFormatters();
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
  const { draft, issued, actions, carriedActions } = data;

  return (
    <>
      <PageHeader
        title={
          draft && !issued && meeting
            ? t('minutes.draftOf', {
                meeting: titleOf(meeting),
                date: format.date(new Date(meeting.scheduledAt)),
              })
            : t('minutes.title')
        }
        breadcrumbs={[
          { label: t('title'), to: MEETINGS_PATH.replace('$projectId', projectId) },
          {
            label: issued?.meetingRef ?? t('minutes.meeting'),
            to: MEETING_PATH.replace('$projectId', projectId).replace('$meetingId', meetingId),
          },
          { label: t('minutes.title') },
        ]}
      />
      <p className="mb-4">
        <Link
          to={ACTIONS_PATH}
          params={{ projectId }}
          className="inline-flex min-h-11 items-center text-accent-text underline"
        >
          {t('actions.all')}
        </Link>
      </p>
      <div className="flex max-w-3xl flex-col gap-4">
        {carriedActions.length > 0 && (
          <ActionList projectId={projectId} actions={carriedActions} title={t('minutes.carried')} />
        )}
        {issued && <IssuedMinutes projectId={projectId} minutes={issued} />}
        {draft && !issued && (
          <MinutesDraft
            projectId={projectId}
            meetingId={meetingId}
            draft={draft}
            actions={actions}
          />
        )}
        {actions.includes('startDraft') && (
          <div>
            <Button
              isLoading={change.isPending}
              onClick={() => {
                change.mutate({ command: 'start' });
              }}
            >
              {t('minutes.start')}
            </Button>
            {change.error && <CommandError error={change.error} />}
          </div>
        )}
        {!issued && !draft && !actions.includes('startDraft') && <p>{t('minutes.notIssued')}</p>}
      </div>
    </>
  );
}
