import { INCIDENT_STATUSES, type IncidentStatus } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import { Button, PageHeader, Select, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useProjectId } from '../../shell/use-project-id';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { IncidentList } from './incident-list';
import { INCIDENT_PATH } from './incident-names';
import { useIncidentChoices, useIncidentList, useReportIncident } from './incident-queries';
import { IncidentReportDialog } from './incident-report-dialog';

/**
 * The incidents the caller may see, and the report. Many who may report may not read: they get the
 * report alone, and the number of what they sent.
 */
export function IncidentsPage() {
  const { t } = useTranslation('incidents');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const [status, setStatus] = useState<IncidentStatus>();
  const [isReporting, setReporting] = useState(false);
  const [sent, setSent] = useState<string>();
  const list = useIncidentList(user, projectId, status);
  const choices = useIncidentChoices(user, projectId);
  const report = useReportIncident(user, projectId);
  const readsNone = isRefusal(list.error);
  const reportsNone = isRefusal(choices.error);
  useRefusableTitle(t('title'), reportsNone ? list.error : null);

  if (readsNone && reportsNone) return <NotFoundPage />;
  if (readsNone && choices.isPending) return <Skeleton />;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t(readsNone ? 'reportOnly' : 'description')}
        actions={
          choices.data && (
            <Button
              onClick={() => {
                report.reset();
                setSent(undefined);
                setReporting(true);
              }}
            >
              {t('new')}
            </Button>
          )
        }
      />
      <p role="status" className="mb-4 empty:hidden">
        {sent !== undefined && t('sent', { ref: `\u2068${sent}\u2069` })}
      </p>
      {!readsNone && (
        <>
          <Select
            className="mb-4 max-w-72"
            label={t('list.status')}
            value={status ?? ''}
            placeholder={t('list.allStatuses')}
            options={INCIDENT_STATUSES.map((value) => ({ value, label: t(`state.${value}`) }))}
            onChange={(event) => {
              setStatus(INCIDENT_STATUSES.find((value) => value === event.target.value));
            }}
          />
          <IncidentList projectId={projectId} list={list} isFiltered={status !== undefined} />
        </>
      )}
      {isReporting && choices.data && (
        <IncidentReportDialog
          choices={choices.data}
          isBusy={report.isPending}
          error={report.error}
          onClose={() => {
            setReporting(false);
          }}
          onSave={(body) => {
            report.mutate(body, {
              onSuccess: (incident) => {
                setReporting(false);
                if (readsNone) setSent(incident.ref);
                else {
                  void navigate({
                    to: INCIDENT_PATH,
                    params: { projectId, incidentId: incident.id },
                  });
                }
              },
            });
          }}
        />
      )}
    </>
  );
}
