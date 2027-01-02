import { appointableRoles, type Company, type Member, type OpenInvitation } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCompanyCan } from '../../shell/company-permissions';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { ConfirmDialog } from './confirm-dialog';
import { MemberRolesDialog } from './member-roles-dialog';
import { InvitationDialog, type InvitationAsk, type InviteAs } from './invitation-dialog';
import { useCompanies, useInvitations, useMembers, useTakeAway } from './queries';
import { NotFoundPage } from '../../routes/not-found-page';
import { SecondFactorDialog } from './second-factor-dialog';

export function CompanyPage() {
  const { t } = useTranslation('setup');
  const { companyId = '' }: { companyId?: string } = useParams({ strict: false });
  const companies = useCompanies(useSignedInUser());
  const nameOf = useCompanyName();
  const company = companies.data?.find((one) => one.id === companyId);
  const title = company ? nameOf(company) : t('companies.title');
  useRefusableTitle(title, companies.error);

  const breadcrumbs = [{ label: t('company.back'), to: '/set-up/companies' }, { label: title }];
  if (companies.isPending) return <Skeleton />;
  if (isRefusal(companies.error)) return <NotFoundPage />;
  if (companies.error && companies.data === undefined) {
    return <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />;
  }
  if (!company) {
    return (
      <>
        <PageHeader title={title} breadcrumbs={breadcrumbs} />
        <EmptyState title={t('company.notFound')} headingLevel={2} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={title} breadcrumbs={breadcrumbs} />
      {company.canSignIn ? (
        <CompanyPeople key={company.id} company={company} />
      ) : (
        <p>{t('company.recordOnlyNote')}</p>
      )}
    </>
  );
}

/**
 * What may be invited here. Another company's people are invited by that company: the host only
 * makes its first administrators (RULINGS 32).
 */
function inviteAs(
  company: Company,
  ownCompanyId: string | null,
  members: readonly Member[],
): InviteAs | undefined {
  if (company.id === ownCompanyId) return 'either';
  const hasAdministrator = members.some(
    (member) => member.signedIn && member.companyRoles.includes('organisation_admin'),
  );
  return hasAdministrator ? undefined : 'administrator';
}

/** On another company's page only an administrator's link is made again (RULINGS 32). */
function mayRenew(company: Company, ownCompanyId: string | null, invitation: OpenInvitation) {
  return company.id === ownCompanyId || invitation.companyRoles.includes('organisation_admin');
}

function CompanyPeople({ company }: { readonly company: Company }) {
  const { t } = useTranslation('setup');
  const user = useSignedInUser();
  const can = useCompanyCan();
  const format = useFormatters();
  const members = useMembers(user, company.id, can('user:view'));
  const invitations = useInvitations(user, company.id, can('invitation:view'));
  const takeAway = useTakeAway(user, company.id);
  const [asked, setAsked] = useState<InvitationAsk>();
  const [confirming, setConfirming] = useState<
    { readonly member: Member } | { readonly invitation: OpenInvitation }
  >();
  const [resetting, setResetting] = useState<Member>();

  const [rolesOf, setRolesOf] = useState<string>();
  // Jobs are given by the company's own administrator, never to themselves (RULINGS 32).
  const offered =
    company.id === user.organisationId && can('role:assign')
      ? appointableRoles(company.partyTypes)
      : [];
  const shown = members.data?.find((member) => member.membershipId === rolesOf);

  const as = members.data ? inviteAs(company, user.organisationId, members.data) : undefined;
  const roleNames = (roles: Member['companyRoles']) =>
    roles.length === 0 ? t('roles.none') : roles.map((role) => t(`roles.${role}`)).join(' · ');
  const close = () => {
    setConfirming(undefined);
    takeAway.reset();
  };

  const memberColumns: readonly DataTableColumn<Member>[] = [
    { key: 'name', header: t('company.person'), cell: (member) => <bdi>{member.displayName}</bdi> },
    { key: 'role', header: t('company.role'), cell: (member) => roleNames(member.companyRoles) },
    {
      key: 'state',
      header: t('company.state'),
      cell: (member) => (
        <Badge tone={member.signedIn ? 'success' : 'neutral'}>
          {t(member.signedIn ? 'company.signedIn' : 'company.notSignedIn')}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      cell: (member) =>
        member.userId !== user.userId && (
          <span className="flex flex-wrap justify-end gap-2">
            {offered.length > 0 && member.status === 'active' && (
              <Button
                variant="quiet"
                size="sm"
                aria-label={t('memberRoles.open', { name: member.displayName })}
                onClick={() => {
                  setRolesOf(member.membershipId);
                }}
              >
                {t('memberRoles.button')}
              </Button>
            )}
            {/* Somebody who never signed in has no factor yet. */}
            {can('user:suspend') && member.signedIn && (
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setResetting(member);
                }}
              >
                {t('actions.resetSecondFactor')}
              </Button>
            )}
            {can('user:suspend') && (
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setConfirming({ member });
                }}
              >
                {t('actions.remove')}
              </Button>
            )}
          </span>
        ),
    },
  ];

  const invitationColumns: readonly DataTableColumn<OpenInvitation>[] = [
    {
      key: 'name',
      header: t('company.person'),
      cell: (invitation) => <bdi>{invitation.displayName}</bdi>,
    },
    {
      key: 'role',
      header: t('company.role'),
      cell: (invitation) => roleNames(invitation.companyRoles),
    },
    {
      key: 'state',
      header: t('company.state'),
      cell: (invitation) =>
        invitation.expired ? (
          <Badge tone="warning">{t('company.expired')}</Badge>
        ) : (
          `${t('company.expires')} ${format.date(new Date(invitation.expiresAt))}`
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      cell: (invitation) => (
        <span className="flex flex-wrap justify-end gap-2">
          {can('user:invite') && mayRenew(company, user.organisationId, invitation) && (
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                setAsked({ renew: invitation });
              }}
            >
              {t('actions.renew')}
            </Button>
          )}
          {can('invitation:revoke') && (
            <Button
              variant="quiet"
              size="sm"
              onClick={() => {
                setConfirming({ invitation });
              }}
            >
              {t('actions.withdraw')}
            </Button>
          )}
        </span>
      ),
    },
  ];

  const name =
    confirming === undefined
      ? ''
      : 'member' in confirming
        ? confirming.member.displayName
        : confirming.invitation.displayName;

  return (
    <div className="flex flex-col gap-6">
      {can('user:invite') && as !== undefined && (
        <div>
          <Button
            onClick={() => {
              setAsked({ as });
            }}
          >
            {t(as === 'administrator' ? 'actions.inviteAdministrator' : 'actions.invite')}
          </Button>
        </div>
      )}
      {members.data && as === undefined && <p>{t('company.ownAdminsNote')}</p>}
      {can('invitation:view') && (
        <Card title={t('company.invitations')}>
          {invitations.error && invitations.data === undefined ? (
            <ErrorState error={invitations.error} onRetry={() => void invitations.refetch()} />
          ) : (
            <DataTable
              caption={t('company.invitationsCaption')}
              isCaptionHidden
              columns={invitationColumns}
              rows={invitations.data ?? []}
              getRowId={(invitation) => invitation.invitationId}
              isLoading={invitations.isPending}
              emptyState={<EmptyState title={t('company.noInvitations')} headingLevel={3} />}
            />
          )}
        </Card>
      )}
      {can('user:view') && (
        <Card title={t('company.people')}>
          {members.error && members.data === undefined ? (
            <ErrorState error={members.error} onRetry={() => void members.refetch()} />
          ) : (
            <DataTable
              caption={t('company.peopleCaption')}
              isCaptionHidden
              columns={memberColumns}
              rows={members.data ?? []}
              getRowId={(member) => member.membershipId}
              isLoading={members.isPending}
              emptyState={<EmptyState title={t('company.noPeople')} headingLevel={3} />}
            />
          )}
        </Card>
      )}
      {shown && (
        <MemberRolesDialog
          companyId={company.id}
          member={shown}
          offered={offered}
          onClose={() => {
            setRolesOf(undefined);
          }}
        />
      )}
      {asked && (
        <InvitationDialog
          companyId={company.id}
          ask={asked}
          onClose={() => {
            setAsked(undefined);
          }}
        />
      )}
      {resetting && (
        <SecondFactorDialog
          companyId={company.id}
          member={resetting}
          onClose={() => {
            setResetting(undefined);
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={t('member' in confirming ? 'remove.title' : 'withdraw.title', { name })}
          body={t('member' in confirming ? 'remove.body' : 'withdraw.body')}
          verb={t('member' in confirming ? 'actions.remove' : 'actions.withdraw')}
          error={takeAway.error}
          isPending={takeAway.isPending}
          onClose={close}
          onConfirm={() => {
            takeAway.mutate(
              'member' in confirming
                ? { remove: confirming.member.membershipId }
                : { withdraw: confirming.invitation.invitationId },
              { onSuccess: close },
            );
          }}
        />
      )}
    </div>
  );
}
