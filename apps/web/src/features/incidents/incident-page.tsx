import type { IncidentDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import { Badge, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useProjectId } from '../../shell/use-project-id';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from '../hse/permit-names';
import { useNames } from '../quality/names';
import { useSlotTime } from '../quality/slot-time';
import { STATUS_TONE } from './incident-names';
import { useIncident } from './incident-queries';

/** One incident, as the caller's company may read it. */
export function IncidentPage() {
  const { t } = useTranslation('incidents');
  const projectId = useProjectId() ?? '';
  const { incidentId = '' }: { incidentId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const incident = useIncident(user, projectId, incidentId);
  useRefusableTitle(incident.data?.ref ?? t('title'), incident.error);

  if (isRefusal(incident.error)) return <NotFoundPage />;
  if (incident.isPending) return <Skeleton />;
  if (!incident.data) {
    return (
      <ErrorState
        title={t('one.loadFailed')}
        error={incident.error}
        onRetry={() => void incident.refetch()}
        headingLevel={1}
      />
    );
  }
  return <IncidentFacts incident={incident.data} />;
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function IncidentFacts({ incident }: { readonly incident: IncidentDetail }) {
  const { t } = useTranslation('incidents');
  const slotTime = useSlotTime();
  const companyName = useCompanyName();
  const { path } = useNames();
  return (
    <>
      <PageHeader
        title={incident.ref}
        description={t(`kind.${incident.reportedKind}`)}
        actions={<Badge tone={STATUS_TONE[incident.status]}>{t(`state.${incident.status}`)}</Badge>}
      />
      {incident.summary === null && <p className="mb-4 text-text-muted">{t('one.sharedView')}</p>}
      <dl className="grid gap-3 rounded-card border border-card-line bg-surface p-4 sm:grid-cols-2">
        <Fact label={t('one.occurred')}>{slotTime(incident.occurredAt)}</Fact>
        <Fact label={t('one.place')}>
          <bdi>{path(incident.location)}</bdi>
        </Fact>
        <Fact label={t('one.reporter')}>
          <bdi>{companyName(incident.ownerName)}</bdi>
        </Fact>
        <Fact label={t('one.class')}>
          {incident.class === null ? t('one.notClassified') : t(`class.${incident.class}`)}
        </Fact>
        <Fact label={t('one.work')}>
          {t(
            incident.workStopped && incident.workResumedAt === null
              ? 'list.workStopped'
              : incident.workStopped
                ? 'one.workResumed'
                : 'one.workNotStopped',
          )}
        </Fact>
        <Fact label={t('one.shared')}>
          <span dir="auto">{incident.sharedSummary}</span>
        </Fact>
        {incident.summary !== null && (
          <Fact label={t('one.summary')}>
            <span dir="auto">{incident.summary}</span>
          </Fact>
        )}
      </dl>
      {incident.cases.length > 0 && (
        <section className="mt-4">
          <h2 className="mb-2 text-lg font-semibold">{t('one.injured')}</h2>
          <ul className="rounded-card border border-card-line bg-surface">
            {incident.cases.map((one) => (
              <li key={one.id} className="border-b border-divider p-3 last:border-b-0">
                <p>
                  {t('one.case', { number: one.caseNo })} <bdi>{companyName(one.employerName)}</bdi>
                </p>
                <p className="text-sm text-text-muted">
                  {one.injuryClass === null
                    ? t('one.notClassified')
                    : t(`class.${one.injuryClass}`)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
