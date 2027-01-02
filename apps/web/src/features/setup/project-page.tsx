import type { Participation } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  type BadgeTone,
  type DataTableColumn,
} from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { AppointDialog } from './appoint-dialog';
import { useParticipantName } from './company-name';
import {
  type StandingStep,
  useAppointment,
  useCompanies,
  useParticipations,
  useRegisteredProjects,
} from './queries';
import { StandingDialog } from './standing-dialog';
import { NotFoundPage } from '../../routes/not-found-page';

const STATUS = {
  invited: { label: 'project.statusInvited', tone: 'warning' },
  active: { label: 'project.statusActive', tone: 'success' },
  suspended: { label: 'project.statusSuspended', tone: 'danger' },
  removed: { label: 'project.statusRemoved', tone: 'neutral' },
} as const satisfies Record<Participation['status'], { label: string; tone: BadgeTone }>;

/** What may be asked of an appointment. No part of the host company is ever suspended. */
function stepFor(row: Participation, hostCompanyId: string | undefined): StandingStep | undefined {
  if (row.status === 'suspended') return 'reinstate';
  if (row.status !== 'active' || hostCompanyId === undefined) return undefined;
  return row.organisationId === hostCompanyId ? undefined : 'suspend';
}

export function ProjectPage() {
  const { t } = useTranslation(['setup', 'shell']);
  const { projectId = '' }: { projectId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const projects = useRegisteredProjects(user);
  const project = projects.data?.find((one) => one.id === projectId);
  const title = project?.name ?? t('projects.title');
  useRefusableTitle(title, projects.error);
  const breadcrumbs = [{ label: t('projects.title'), to: '/set-up/projects' }, { label: title }];

  if (projects.isPending) return <Skeleton />;
  if (isRefusal(projects.error)) return <NotFoundPage />;
  if (projects.error && projects.data === undefined) {
    return <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />;
  }
  return (
    <>
      <PageHeader title={title} breadcrumbs={breadcrumbs} />
      {project ? (
        <Participants key={project.id} projectId={project.id} />
      ) : (
        <EmptyState title={t('project.notFound')} headingLevel={2} />
      )}
    </>
  );
}

function Participants({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation(['setup', 'shell']);
  const user = useSignedInUser();
  const can = useCompanyCan();
  const participations = useParticipations(user, projectId);
  const companies = useCompanies(user);
  const nameOf = useParticipantName();
  const activate = useAppointment(user, projectId);
  const [isAppointing, setAppointing] = useState(false);
  const [changing, setChanging] = useState<{ step: StandingStep; participation: Participation }>();

  const columns: readonly DataTableColumn<Participation>[] = [
    {
      key: 'name',
      header: t('companies.name'),
      cell: (row) =>
        can('role:view') ? (
          <Link
            to={`/set-up/projects/${projectId}/companies/${row.participantId}`}
            className="underline"
          >
            <bdi>{nameOf(row)}</bdi>
          </Link>
        ) : (
          <bdi>{nameOf(row)}</bdi>
        ),
    },
    {
      key: 'part',
      header: t('project.part'),
      cell: (row) => t(`shell:partyType.${row.partyType}`),
    },
    {
      key: 'status',
      header: t('project.status'),
      cell: (row) => (
        <span className="flex flex-col gap-1">
          <Badge tone={STATUS[row.status].tone}>{t(STATUS[row.status].label)}</Badge>
          {row.statusReason !== null && (
            <bdi dir="auto" className="max-w-xs text-xs wrap-anywhere text-text-muted">
              {row.statusReason}
            </bdi>
          )}
          {row.waitingFor !== null && (
            <span className="text-xs text-text-muted">
              {t(
                row.waitingFor === 'acceptance'
                  ? 'project.waitingAcceptance'
                  : 'project.waitingActivation',
              )}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      cell: (row) => {
        if (!can('participant:edit')) return null;
        if (row.waitingFor === 'activation') {
          return (
            <Button
              variant="secondary"
              size="sm"
              isLoading={activate.isPending}
              onClick={() => {
                activate.mutate({ activate: row.participantId });
              }}
            >
              {t('project.activate')}
            </Button>
          );
        }
        const step = stepFor(row, companies.data?.find((company) => company.isHost)?.id);
        return (
          step !== undefined && (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t(`standing.${step}.open`, { company: nameOf(row) })}
              onClick={() => {
                setChanging({ step, participation: row });
              }}
            >
              {t(`standing.${step}.verb`)}
            </Button>
          )
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {can('participant:invite') && (
        <div>
          <Button
            disabled={companies.data === undefined || participations.data === undefined}
            onClick={() => {
              setAppointing(true);
            }}
          >
            {t('project.appoint')}
          </Button>
        </div>
      )}
      {activate.error !== null && (
        <ErrorState title={t('failed')} error={activate.error} headingLevel={2} />
      )}
      {participations.error && participations.data === undefined ? (
        <ErrorState error={participations.error} onRetry={() => void participations.refetch()} />
      ) : (
        <DataTable
          caption={t('project.caption')}
          isCaptionHidden
          columns={columns}
          rows={participations.data ?? []}
          getRowId={(row) => row.participantId}
          isLoading={participations.isPending}
          emptyState={<EmptyState title={t('project.noCompanies')} headingLevel={2} />}
        />
      )}
      {changing !== undefined && (
        <StandingDialog
          projectId={projectId}
          step={changing.step}
          participation={changing.participation}
          onClose={() => {
            setChanging(undefined);
          }}
        />
      )}
      {isAppointing && (
        <AppointDialog
          projectId={projectId}
          companies={(companies.data ?? []).filter((company) => !company.isHost)}
          participations={participations.data ?? []}
          onClose={() => {
            setAppointing(false);
          }}
        />
      )}
    </div>
  );
}
