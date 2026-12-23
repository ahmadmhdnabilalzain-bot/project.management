import {
  activateParticipantRoute,
  appointCompanyRoute,
  createCompanyRoute,
  createProjectRoute,
  inviteMemberRoute,
  listCompaniesRoute,
  listCompanyMembersRoute,
  listInvitationsRoute,
  listParticipationsRoute,
  listRegisteredProjectsRoute,
  removeMemberRoute,
  renewInvitationRoute,
  withdrawInvitationRoute,
  type AppointCompany,
  type Company,
  type CreateCompany,
  type CreateProject,
  type InviteMember,
  type IssuedInvitationAnswer,
  type Member,
  type OpenInvitation,
  type Participation,
  type Project,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../submittals/operation-key';

const PAGE = '100';

/** Under the person and their company, like every cached answer of theirs. */
const setupKey = ({ identityId, organisationId }: ProjectScope) =>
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
