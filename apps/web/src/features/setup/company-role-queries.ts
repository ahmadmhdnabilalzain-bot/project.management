import {
  appointRoleRoute,
  listGivableCompanyRolesRoute,
  removeRoleRoute,
  type CompanyStaffRoleKey,
  type Member,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKeys } from '../../api/use-operation-key';
import { setupKey } from './queries';

/** The staff roles that work in a company of this one's type: the server decides. */
export function useGivableRoles(scope: ProjectScope, companyId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...setupKey(scope), 'givable-company-roles', companyId],
    queryFn: async ({ signal }): Promise<readonly CompanyStaffRoleKey[]> => {
      const { data, status } = await client.call(listGivableCompanyRolesRoute, {
        signal,
        params: { organisationId: companyId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listGivableCompanyRolesRoute.operationId, status);
      }
      return data.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export interface RoleChange {
  readonly member: Member;
  readonly give: readonly CompanyStaffRoleKey[];
  readonly take: readonly CompanyStaffRoleKey[];
}

/** One request a role, each on the version of the membership the one before it left. */
export function useCompanyRoleChange(scope: ProjectScope, companyId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const { keyFor, forget } = useOperationKeys();
  return useMutation({
    mutationFn: async ({ member, give, take }: RoleChange): Promise<void> => {
      const params = { organisationId: companyId, membershipId: member.membershipId };
      let { rowVersion } = member;
      for (const roleKey of give) {
        const { data, status } = await client.call(appointRoleRoute, {
          params,
          body: { roleKey },
          ifMatch: rowVersion,
          idempotencyKey: keyFor(['company-role', member.membershipId, roleKey, rowVersion]),
        });
        if (!('rowVersion' in data)) {
          throw unexpectedAnswer(appointRoleRoute.operationId, status);
        }
        ({ rowVersion } = data);
      }
      for (const roleKey of take) {
        const { data, status } = await client.call(removeRoleRoute, {
          params: { ...params, roleKey },
          ifMatch: rowVersion,
        });
        if (!('rowVersion' in data)) {
          throw unexpectedAnswer(removeRoleRoute.operationId, status);
        }
        ({ rowVersion } = data);
      }
    },
    onSuccess: forget,
    // Also after a failure: what was done before it is on the server.
    onSettled: () => queries.invalidateQueries({ queryKey: setupKey(scope) }),
  });
}
