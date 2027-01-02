import type { AuthorityChoices, AuthorityVisitDetail } from '@pm/contracts';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { NodePath } from '../quality/node-path';
import { ActionsCard } from './actions-card';
import { AttendeesCard } from './attendees-card';
import { CommandError } from './command-error';
import { useAuthorityCommand } from './commands';
import { Fact } from './fact';
import { useAuthorityNames, VISIT_TONE } from './names';
import { VISIT_PATH } from './paths';
import { PenaltiesCard } from './penalties-card';
import { useChoices, useVisit } from './queries';
import { ResultDialog } from './result-dialog';
import { CancelDialog, ScheduleDialog, TakeOverDialog } from './visit-dialogs';
import { useVisitWhen } from './visit-when';

type Asking = 'schedule' | 'result' | 'cancel' | 'takeOver';

/** One visit: when and where, its result, the comments to close and what was imposed. */
export function VisitPage() {
  const { t } = useTranslation('authority');
  const projectId = useProjectId() ?? '';
  const { inspectionId = '' }: { inspectionId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const query = useVisit(user, projectId, inspectionId);
  const choices = useChoices(user, projectId);
  useDocumentTitle(query.data?.ref ?? t('visits.title'));

  if (query.isPending) return <Skeleton />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
        headingLevel={1}
      />
    );
  }
  return (
    <Record key={query.data.id} visit={query.data} projectId={projectId} choices={choices.data} />
  );
}

function Record({
  visit,
  projectId,
  choices,
}: {
  readonly visit: AuthorityVisitDetail;
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t } = useTranslation('authority');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const { company, authority, visitType, place } = useAuthorityNames(choices);
  const when = useVisitWhen();
  const command = useAuthorityCommand(user, projectId);
  const [asking, setAsking] = useState<Asking>();
  const at = { inspectionId: visit.id, version: visit.rowVersion };
  const node = place(visit.locationNodeId);

  const ask = (next: Asking) => {
    command.reset();
    setAsking(next);
  };
  const close = () => {
    setAsking(undefined);
  };
  const dialog = { visit, command, projectId, choices, onClose: close };

  return (
    <>
      <PageHeader
        title={visit.ref}
        breadcrumbs={[
          { label: t('visits.title'), to: `/projects/${projectId}/authorities/visits` },
          { label: visit.ref },
        ]}
        subtitle={<Badge tone={VISIT_TONE[visit.status]}>{t(`visit.${visit.status}`)}</Badge>}
        actions={
          <>
            {visit.may.cancel && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('cancel');
                }}
              >
                {t('visit.cancel')}
              </Button>
            )}
            {visit.may.schedule && (
              <Button
                variant="secondary"
                onClick={() => {
                  ask('schedule');
                }}
              >
                {t('visit.schedule')}
              </Button>
            )}
            {visit.may.markHeld && (
              <Button
                disabled={command.isPending}
                onClick={() => {
                  command.mutate({ kind: 'held', ...at });
                }}
              >
                {t('visit.markHeld')}
              </Button>
            )}
            {visit.may.recordResult && (
              <Button
                onClick={() => {
                  ask('result');
                }}
              >
                {t('visit.recordResult')}
              </Button>
            )}
            {visit.takeOverOrgIds.length > 0 && (
              <Button
                onClick={() => {
                  ask('takeOver');
                }}
              >
                {t('visit.takeOver')}
              </Button>
            )}
            {visit.may.reinspect && (
              <Button
                disabled={command.isPending}
                onClick={() => {
                  command.mutate(
                    { kind: 'reinspect', inspectionId: visit.id },
                    {
                      onSuccess: (inspectionId) => {
                        if (inspectionId) {
                          void navigate({ to: VISIT_PATH, params: { projectId, inspectionId } });
                        }
                      },
                    },
                  );
                }}
              >
                {t('visit.reinspect')}
              </Button>
            )}
          </>
        }
      />
      {asking === undefined && <CommandError error={command.error} />}
      {visit.reportOverdue && (
        <p className="mb-4 border-s-4 border-attention ps-3">{t('visit.reportOverdue')}</p>
      )}
      <dl className="mb-6 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t('visit.type')}>
          <bdi>{visit.inspectionTypeNote ?? visitType(visit.inspectionType)}</bdi>
        </Fact>
        <Fact label={t('authority')}>
          <bdi>{authority(visit.authorityKey)}</bdi>
        </Fact>
        <Fact label={t('visit.place')}>{node && <NodePath node={node} />}</Fact>
        <Fact label={t('visit.host')}>
          <bdi>{company(visit.hostOrgId)}</bdi>
        </Fact>
        <Fact label={t('visit.when')}>{when(visit)}</Fact>
        {visit.attemptNo > 1 && (
          <Fact label={t('visits.title')}>{t('visit.attempt', { number: visit.attemptNo })}</Fact>
        )}
        {visit.result && <Fact label={t('visit.result')}>{t(`result.${visit.result}`)}</Fact>}
        {visit.authorityReference && (
          <Fact label={t('visit.reference')}>
            <bdi>{visit.authorityReference}</bdi>
          </Fact>
        )}
        {(visit.resultReason ?? visit.cancelReason) && (
          <Fact label={t('reason')}>
            <bdi>{visit.resultReason ?? visit.cancelReason}</bdi>
          </Fact>
        )}
      </dl>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <ActionsCard visit={visit} command={command} choices={choices} />
          <PenaltiesCard visit={visit} command={command} projectId={projectId} choices={choices} />
        </div>
        <AttendeesCard visit={visit} command={command} choices={choices} />
      </div>
      {asking === 'schedule' && <ScheduleDialog {...dialog} />}
      {asking === 'cancel' && <CancelDialog {...dialog} />}
      {asking === 'result' && <ResultDialog {...dialog} />}
      {asking === 'takeOver' && (
        <TakeOverDialog
          {...dialog}
          companies={visit.takeOverOrgIds.map((id) => ({ value: id, label: company(id) }))}
        />
      )}
    </>
  );
}
