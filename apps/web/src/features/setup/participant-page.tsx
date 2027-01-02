import type { ListedSeat, Participation } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  type DataTableColumn,
} from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { useParticipantName } from './company-name';
import { ConfirmDialog } from './confirm-dialog';
import {
  useMembers,
  useParticipations,
  useRegisteredProjects,
  useSeatChange,
  useSeats,
} from './queries';
import { useRoleName } from './role-name';
import { SeatDialog } from './seat-dialog';
import { NotFoundPage } from '../../routes/not-found-page';

export function ParticipantPage() {
  const { t } = useTranslation('setup');
  const { projectId = '', participantId = '' }: { projectId?: string; participantId?: string } =
    useParams({ strict: false });
  const user = useSignedInUser();
  const projects = useRegisteredProjects(user);
  const participations = useParticipations(user, projectId);
  const nameOf = useParticipantName();
  const project = projects.data?.find((one) => one.id === projectId);
  const participation = participations.data?.find((one) => one.participantId === participantId);
  const title = participation ? nameOf(participation) : t('projects.title');
  useRefusableTitle(title, participations.error, projects.error);
  const breadcrumbs = [
    { label: t('projects.title'), to: '/set-up/projects' },
    { label: project?.name ?? '', to: `/set-up/projects/${projectId}` },
    { label: title },
  ];

  if (participations.isPending || projects.isPending) return <Skeleton />;
  if (isRefusal(participations.error) || isRefusal(projects.error)) return <NotFoundPage />;
  if (participations.error && participations.data === undefined) {
    return (
      <ErrorState error={participations.error} onRetry={() => void participations.refetch()} />
    );
  }
  return (
    <>
      <PageHeader title={title} breadcrumbs={breadcrumbs} />
      {participation ? (
        <Seats key={participantId} projectId={projectId} participation={participation} />
      ) : (
        <EmptyState title={t('seats.notFound')} headingLevel={2} />
      )}
    </>
  );
}

type Confirming =
  { readonly takeOff: ListedSeat } | { readonly takeRole: ListedSeat; readonly roleKey: string };

function Seats({
  projectId,
  participation,
}: {
  readonly projectId: string;
  readonly participation: Participation;
}) {
  const { t } = useTranslation('setup');
  const user = useSignedInUser();
  const can = useCompanyCan();
  const roleName = useRoleName();
  const { participantId, organisationId } = participation;
  const seats = useSeats(user, projectId, participantId, can('role:view'));
  const members = useMembers(user, organisationId, can('user:view'));
  const change = useSeatChange(user, projectId, participantId);
  const [adding, setAdding] = useState<{ readonly seat?: ListedSeat }>();
  const [confirming, setConfirming] = useState<Confirming>();
  const seated = new Set(seats.data?.map((seat) => seat.userId));
  // Nobody is offered before both lists are here: a seated person would be offered again.
  const candidates =
    seats.data && members.data?.filter((one) => one.status === 'active' && !seated.has(one.userId));
  const close = () => {
    setConfirming(undefined);
    change.reset();
  };

  const columns: readonly DataTableColumn<ListedSeat>[] = [
    { key: 'name', header: t('seats.person'), cell: (seat) => <bdi>{seat.displayName}</bdi> },
    {
      key: 'roles',
      header: t('seats.roles'),
      // Stacked on a phone, the roles take the row: beside the buttons they would run into them.
      className: '[.stack-rows_&]:basis-full!',
      cell: (seat) => (
        <ul className="flex flex-col gap-1">
          {seat.roles.map((roleKey) => (
            <li key={roleKey} className="flex flex-wrap items-center gap-2">
              <span className="whitespace-nowrap">{roleName(roleKey)}</span>
              {seat.removableRoles.includes(roleKey) && (
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={t('seats.removeRole', { role: roleName(roleKey) })}
                  onClick={() => {
                    setConfirming({ takeRole: seat, roleKey });
                  }}
                >
                  {t('actions.remove')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      cell: (seat) => (
        <span className="flex flex-wrap gap-2 lg:justify-end">
          {seat.mayGiveRole && (
            <Button
              variant="quiet"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                setAdding({ seat });
              }}
            >
              {t('seats.giveRole')}
            </Button>
          )}
          {seat.mayUnseat && (
            <Button
              variant="quiet"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                setConfirming({ takeOff: seat });
              }}
            >
              {t('seats.takeOff')}
            </Button>
          )}
        </span>
      ),
    },
  ];

  const confirmed =
    confirming && ('takeOff' in confirming ? confirming.takeOff : confirming.takeRole);

  return (
    <div className="flex flex-col gap-4">
      {can('role:assign') && participation.status === 'active' && (
        <div>
          <Button
            disabled={candidates === undefined}
            onClick={() => {
              setAdding({});
            }}
          >
            {t('seats.add')}
          </Button>
        </div>
      )}
      {members.error && members.data === undefined && (
        <ErrorState error={members.error} onRetry={() => void members.refetch()} />
      )}
      {seats.error && seats.data === undefined ? (
        <ErrorState error={seats.error} onRetry={() => void seats.refetch()} />
      ) : (
        <DataTable
          caption={t('seats.caption')}
          isCaptionHidden
          columns={columns}
          rows={seats.data ?? []}
          getRowId={(seat) => seat.projectMemberId}
          isLoading={seats.isPending}
          emptyState={<EmptyState title={t('seats.none')} headingLevel={2} />}
        />
      )}
      {adding && (
        <SeatDialog
          projectId={projectId}
          participantId={participantId}
          {...(adding.seat ? { seat: adding.seat } : {})}
          candidates={candidates ?? []}
          onClose={() => {
            setAdding(undefined);
          }}
        />
      )}
      {confirming && confirmed && (
        <ConfirmDialog
          title={t('takeOff' in confirming ? 'takeOff.title' : 'removeRole.title', {
            name: confirmed.displayName,
          })}
          body={
            'takeOff' in confirming
              ? t('takeOff.body')
              : t('removeRole.body', { role: roleName(confirming.roleKey) })
          }
          verb={t('takeOff' in confirming ? 'seats.takeOff' : 'actions.remove')}
          error={change.error}
          isPending={change.isPending}
          onClose={close}
          onConfirm={() => {
            change.mutate(
              'takeOff' in confirming
                ? { takeOff: confirming.takeOff.projectMemberId }
                : { takeRole: confirming.roleKey, from: confirming.takeRole.projectMemberId },
              { onSuccess: close },
            );
          }}
        />
      )}
    </div>
  );
}
