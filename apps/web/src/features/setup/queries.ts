import {
  activateParticipantRoute,
  appointCompanyRoute,
  appointRoleRoute,
  assignProjectRoleRoute,
  createCompanyRoute,
  createProjectRoute,
  inviteMemberRoute,
  listCompaniesRoute,
  listAssignableRolesRoute,
  listCompanyMembersRoute,
  listInvitationsRoute,
  listParticipationsRoute,
  listRegisteredProjectsRoute,
  listRegisterLocationsRoute,
  listSeatsRoute,
  removeMemberRoute,
  removeProjectRoleRoute,
  removeRoleRoute,
  removeSeatRoute,
  reinstateParticipantRoute,
  renewInvitationRoute,
  seatPersonRoute,
  suspendParticipantRoute,
  withdrawInvitationRoute,
  type AppointCompany,
  type AppointedRole,
  type AssignableRoles,
  type Company,
  type CreateCompany,
  type CreateProject,
  type InviteMember,
  type IssuedInvitationAnswer,
  type ListedSeat,
  type LocationChoice,
  type Member,
  type OpenInvitation,
  type Participation,
  type Project,
  type SeatCompany,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const PAGE = '100';

/** Under the person and their company, like every cached answer of theirs. */
export const setupKey = ({ identityId, organisationId }: ProjectScope) =>
  ['set-up', identityId, organisationId] as const;

interface Page<T> {
  readonly data: readonly T[];
  readonly page: { readonly nextCursor: string | null };
}

/** Every page of a short register: an installation has tens of companies, not thousands. */
async function readAll<T>(read: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
  const found: T[] = [];
  let cursor: string | undefined;
  do {
    const { data, page } = await read(cursor);
    found.push(...data);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return found;
}

export function useCompanies(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'companies'],
    queryFn: ({ signal }) =>
      readAll<Company>(async (cursor) => {
        const { data, status } = await client.call(listCompaniesRoute, {
          signal,
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) throw unexpectedAnswer(listCompaniesRoute.operationId, status);
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useMembers(scope: ProjectScope, companyId: string, isAllowed: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'companies', companyId, 'members'],
    enabled: isAllowed,
    queryFn: ({ signal }) =>
      readAll<Member>(async (cursor) => {
        const { data, status } = await client.call(listCompanyMembersRoute, {
          signal,
          params: { companyId },
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) throw unexpectedAnswer(listCompanyMembersRoute.operationId, status);
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useInvitations(scope: ProjectScope, companyId: string, isAllowed: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'companies', companyId, 'invitations'],
    enabled: isAllowed,
    queryFn: ({ signal }) =>
      readAll<OpenInvitation>(async (cursor) => {
        const { data, status } = await client.call(listInvitationsRoute, {
          signal,
          params: { companyId },
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) throw unexpectedAnswer(listInvitationsRoute.operationId, status);
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, what is shown is read again: a refusal may mean it moved on. */
function useRefresh(scope: ProjectScope) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: setupKey(scope) });
}

export function useCreateCompany(scope: ProjectScope) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (body: CreateCompany): Promise<Company> => {
      const { data, status } = await client.call(createCompanyRoute, {
        body,
        idempotencyKey: keyFor(['company', body]),
      });
      if (!('legalNameEn' in data)) {
        throw unexpectedAnswer(createCompanyRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

/** An invitation or a new link for one. The link is in this answer only and is cached nowhere. */
export function useIssueInvitation(scope: ProjectScope, companyId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    gcTime: 0,
    mutationFn: async (
      asked: { invite: InviteMember } | { renew: string; email: string },
    ): Promise<IssuedInvitationAnswer> => {
      const idempotencyKey = keyFor(['invitation', companyId, asked]);
      const { data, status } =
        'invite' in asked
          ? await client.call(inviteMemberRoute, {
              params: { companyId },
              body: asked.invite,
              idempotencyKey,
            })
          : await client.call(renewInvitationRoute, {
              params: { companyId, invitationId: asked.renew },
              body: { email: asked.email },
              idempotencyKey,
            });
      if (!('expiresAt' in data)) throw unexpectedAnswer(inviteMemberRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export function useTakeAway(scope: ProjectScope, companyId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (asked: { withdraw: string } | { remove: string }): Promise<void> => {
      if ('withdraw' in asked) {
        await client.call(withdrawInvitationRoute, {
          params: { companyId, invitationId: asked.withdraw },
        });
        return;
      }
      await client.call(removeMemberRoute, {
        params: { companyId, membershipId: asked.remove },
      });
    },
    onSettled: refresh,
  });
}

/** Gives or takes one company role, against the version of the membership that was shown. */
export function useCompanyRole(scope: ProjectScope, companyId: string, member: Member) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async ({ role, isHeld }: { role: AppointedRole; isHeld: boolean }) => {
      const params = { organisationId: companyId, membershipId: member.membershipId };
      if (isHeld) {
        await client.call(removeRoleRoute, {
          params: { ...params, roleKey: role },
          ifMatch: member.rowVersion,
        });
        return;
      }
      await client.call(appointRoleRoute, {
        params,
        body: { roleKey: role },
        ifMatch: member.rowVersion,
        idempotencyKey: keyFor(['company-role', member.membershipId, member.rowVersion, role]),
      });
    },
    // Awaited, so the next press carries the version this change made.
    onSettled: refresh,
  });
}

export function useRegisteredProjects(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'projects'],
    queryFn: ({ signal }) =>
      readAll<Project>(async (cursor) => {
        const { data, status } = await client.call(listRegisteredProjectsRoute, {
          signal,
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) {
          throw unexpectedAnswer(listRegisteredProjectsRoute.operationId, status);
        }
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useParticipations(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'projects', projectId, 'participants'],
    queryFn: ({ signal }) =>
      readAll<Participation>(async (cursor) => {
        const { data, status } = await client.call(listParticipationsRoute, {
          signal,
          params: { projectId },
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) {
          throw unexpectedAnswer(listParticipationsRoute.operationId, status);
        }
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCreateProject(scope: ProjectScope) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (body: CreateProject): Promise<Project> => {
      const { data, status } = await client.call(createProjectRoute, {
        body,
        idempotencyKey: keyFor(['project', body]),
      });
      if (!('stage' in data)) throw unexpectedAnswer(createProjectRoute.operationId, status);
      return data;
    },
    onSettled: refresh,
  });
}

export type StandingStep = 'suspend' | 'reinstate';

/** Suspends a company on the project, or takes it back, with the reason it will read. */
export function useStanding(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (asked: {
      step: StandingStep;
      participantId: string;
      reason: string;
    }): Promise<void> => {
      const route = asked.step === 'suspend' ? suspendParticipantRoute : reinstateParticipantRoute;
      await client.call(route, {
        params: { projectId, participantId: asked.participantId },
        body: { reason: asked.reason },
        idempotencyKey: keyFor(['standing', projectId, asked]),
      });
    },
    onSettled: refresh,
  });
}

/** An appointment, or bringing one into force. */
export function useAppointment(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (
      asked: { appoint: AppointCompany } | { activate: string },
    ): Promise<void> => {
      const idempotencyKey = keyFor(['appointment', projectId, asked]);
      if ('appoint' in asked) {
        await client.call(appointCompanyRoute, {
          params: { projectId },
          body: asked.appoint,
          idempotencyKey,
        });
        return;
      }
      await client.call(activateParticipantRoute, {
        params: { projectId, participantId: asked.activate },
        idempotencyKey,
      });
    },
    onSettled: refresh,
  });
}

export function useSeats(
  scope: ProjectScope,
  projectId: string,
  participantId: string,
  isAllowed: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'projects', projectId, 'seats', participantId],
    enabled: isAllowed,
    queryFn: ({ signal }) =>
      readAll<ListedSeat>(async (cursor) => {
        const { data, status } = await client.call(listSeatsRoute, {
          signal,
          params: { projectId, participantId },
          query: { limit: PAGE, cursor },
        });
        if (!('page' in data)) throw unexpectedAnswer(listSeatsRoute.operationId, status);
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useAssignableRoles(
  scope: ProjectScope,
  projectId: string,
  participantId: string,
  userId: string,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'projects', projectId, 'assignable', participantId, userId],
    enabled: userId !== '',
    queryFn: async ({ signal }): Promise<AssignableRoles['data']> => {
      const { data, status } = await client.call(listAssignableRolesRoute, {
        signal,
        params: { projectId, participantId },
        query: { userId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listAssignableRolesRoute.operationId, status);
      }
      return data.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type SeatChange =
  | { readonly seat: SeatCompany }
  | { readonly give: string; readonly roles: SeatCompany['roles'] }
  | { readonly takeRole: string; readonly from: string }
  | { readonly takeOff: string };

export function useSeatChange(scope: ProjectScope, projectId: string, participantId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  return useMutation({
    mutationFn: async (change: SeatChange): Promise<void> => {
      if ('seat' in change) {
        await client.call(seatPersonRoute, {
          params: { projectId, participantId },
          body: change.seat,
          idempotencyKey: keyFor(['seat', participantId, change]),
        });
      } else if ('give' in change) {
        // One request a role; a repeat of the same choice sends the same keys.
        for (const role of change.roles) {
          await client.call(assignProjectRoleRoute, {
            params: { projectId, projectMemberId: change.give },
            body: role,
            idempotencyKey: keyFor(['role', change.give, role]),
          });
        }
      } else if ('takeRole' in change) {
        await client.call(removeProjectRoleRoute, {
          params: { projectId, projectMemberId: change.from, roleKey: change.takeRole },
        });
      } else {
        await client.call(removeSeatRoute, {
          params: { projectId, projectMemberId: change.takeOff },
        });
      }
    },
    onSettled: refresh,
  });
}

export function useLocations(scope: ProjectScope, projectId: string, isWanted: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'projects', projectId, 'locations'],
    enabled: isWanted,
    queryFn: ({ signal }) =>
      readAll<LocationChoice>(async (cursor) => {
        const { data, status } = await client.call(listRegisterLocationsRoute, {
          signal,
          params: { projectId },
          query: { limit: '500', cursor },
        });
        if (!('page' in data)) {
          throw unexpectedAnswer(listRegisterLocationsRoute.operationId, status);
        }
        return data;
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
