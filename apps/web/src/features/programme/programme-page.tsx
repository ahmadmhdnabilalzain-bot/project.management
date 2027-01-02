import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  TextField,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ActivityDialog } from './activity-dialog';
import { ActivityGrid } from './activity-grid';
import { CalendarDialog } from './calendar-dialog';
import { FilesDialog } from './files-dialog';
import { LookAheadDialog } from './look-ahead-dialog';
import { WeeklyPlanDialog } from './weekly-plan-dialog';
import { PROGRAMME_PERMISSIONS } from './permissions';
import { useProgramme, useStartProgramme } from './queries';
import { SettingsDialog } from './settings-dialog';
import { VersionsDialog } from './versions-dialog';

/** Rows drawn at once: enough for most sites, and a large file stays usable. */
const PAGE = 300;

type Open =
  | { readonly what: 'activity'; readonly activity: ProgrammeActivity | undefined }
  | { readonly what: 'settings' | 'calendar' | 'files' | 'versions' | 'lookAhead' | 'weeklyPlan' };

/** The programme of the project: activities, their bars and the critical path. */
export function ProgrammePage() {
  const { t } = useTranslation('programme');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const programme = useProgramme(user, projectId);
  const [open, setOpen] = useState<Open>();
  const data = programme.data;
  // Another company's programme: its own activities to read, nothing of the programme to write.
  const isOwnCompanyView = data?.isOwnCompanyView === true;
  const mayEdit = can(PROGRAMME_PERMISSIONS.edit) && !isOwnCompanyView;
  const close = () => {
    setOpen(undefined);
  };

  // The server hides the programme from such a person, which would read as "not started".
  if (!can(PROGRAMME_PERMISSIONS.view)) {
    return (
      <>
        <PageHeader title={t('title')} />
        <EmptyState headingLevel={2} title={t('noAccess.title')} description={t('noAccess.body')} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          data != null && (
            <div className="flex flex-wrap gap-2">
              {can(PROGRAMME_PERMISSIONS.lookAhead) && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setOpen({ what: 'lookAhead' });
                  }}
                >
                  {t('lookAhead.title')}
                </Button>
              )}
              {can(PROGRAMME_PERMISSIONS.lookAhead) && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setOpen({ what: 'weeklyPlan' });
                  }}
                >
                  {t('weeklyPlan.title')}
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen({ what: 'files' });
                }}
              >
                {t('files.title')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen({ what: 'versions' });
                }}
              >
                {t('versions.title')}
              </Button>
              {mayEdit && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOpen({ what: 'calendar' });
                    }}
                  >
                    {t('calendar.title')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOpen({ what: 'settings' });
                    }}
                  >
                    {t('settings.title')}
                  </Button>
                  <Button
                    onClick={() => {
                      setOpen({ what: 'activity', activity: undefined });
                    }}
                  >
                    {t('activity.new')}
                  </Button>
                </>
              )}
            </div>
          )
        }
      />
      {programme.error && (
        <ErrorState
          title={t('loadFailed')}
          error={programme.error}
          onRetry={() => void programme.refetch()}
          className="mb-4"
        />
      )}
      {programme.isPending && <Skeleton />}
      {isOwnCompanyView && <p className="mb-3 text-sm">{t('ownCompanyView')}</p>}
      {data === null && <NotStarted projectId={projectId} mayStart={mayEdit} />}
      {data != null && (
        <Activities
          programme={data}
          onOpen={
            mayEdit
              ? (activity) => {
                  setOpen({ what: 'activity', activity });
                }
              : undefined
          }
        />
      )}
      {data != null && open?.what === 'activity' && (
        <ActivityDialog programme={data} activity={open.activity} onClose={close} />
      )}
      {data != null && open?.what === 'settings' && (
        <SettingsDialog programme={data} onClose={close} />
      )}
      {data != null && open?.what === 'calendar' && (
        <CalendarDialog programme={data} onClose={close} />
      )}
      {data != null && open?.what === 'files' && <FilesDialog programme={data} onClose={close} />}
      {data != null && open?.what === 'lookAhead' && (
        <LookAheadDialog programme={data} onClose={close} />
      )}
      {data != null && open?.what === 'weeklyPlan' && (
        <WeeklyPlanDialog programme={data} onClose={close} />
      )}
      {data != null && open?.what === 'versions' && (
        <VersionsDialog programme={data} onClose={close} />
      )}
    </>
  );
}

function Activities({
  programme,
  onOpen,
}: {
  readonly programme: Programme;
  readonly onOpen: ((activity: ProgrammeActivity) => void) | undefined;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const [shown, setShown] = useState(PAGE);
  const { activities, projectFinish } = programme;
  if (activities.length === 0) {
    return <EmptyState headingLevel={2} title={t('empty.title')} description={t('empty.body')} />;
  }
  const critical = activities.filter((activity) => activity.critical).length;
  return (
    <>
      <p className="mb-3 text-text-muted">
        {projectFinish !== null &&
          t('summary.finish', { date: format.date(new Date(projectFinish)) })}{' '}
        {t('summary.critical', { count: critical })}
      </p>
      <ActivityGrid programme={programme} rows={activities.slice(0, shown)} onOpen={onOpen} />
      {activities.length > shown && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-text-muted">
            {t('summary.showing', { shown, count: activities.length })}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setShown(shown + PAGE);
            }}
          >
            {t('summary.more')}
          </Button>
        </div>
      )}
    </>
  );
}

function NotStarted({
  projectId,
  mayStart,
}: {
  readonly projectId: string;
  readonly mayStart: boolean;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const start = useStartProgramme(user, projectId);
  const [date, setDate] = useState('');
  return (
    <>
      {start.error && (
        <ErrorState
          title={t('saveFailed')}
          description={t('saveFailedBody')}
          error={start.error}
          className="mb-4"
          headingLevel={2}
        />
      )}
      <EmptyState
        headingLevel={2}
        title={t('notStarted.title')}
        description={t(mayStart ? 'notStarted.body' : 'notStarted.readerBody')}
        action={
          mayStart && (
            <form
              className="flex flex-wrap items-end justify-center gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (date !== '') start.mutate(date);
              }}
            >
              <TextField
                type="date"
                required
                label={t('settings.projectStart')}
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                }}
              />
              <Button type="submit" isLoading={start.isPending}>
                {t('notStarted.start')}
              </Button>
            </form>
          )
        }
      />
    </>
  );
}
