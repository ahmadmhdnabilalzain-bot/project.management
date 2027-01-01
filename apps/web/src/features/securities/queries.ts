import {
  createBondRoute,
  createPolicyRoute,
  endBondRoute,
  endPolicyRoute,
  extendBondRoute,
  extendPolicyRoute,
  getBondRoute,
  getBondValueRoute,
  getPolicyRoute,
  getPolicyValueRoute,
  listBondsRoute,
  listPoliciesRoute,
  putBondValueRoute,
  putPolicyValueRoute,
  type BondList,
  type CreateBond,
  type CreatePolicy,
  type EndSecurity,
  type ExtendSecurity,
  type PolicyList,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import type { AnyValue, AnyValueInput, Family, Security } from './securities';

/** Under the project's key, so it is dropped with the project's own answers. */
const familyKey = (scope: ProjectScope, projectId: string, family: Family) =>
  [...projectQueryKeys.detail(scope, projectId), family] as const;

export function useSecurityList(scope: ProjectScope, projectId: string, family: Family) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...familyKey(scope, projectId, family), 'list'],
    queryFn: async ({ signal }): Promise<BondList | PolicyList> => {
      const route = family === 'bonds' ? listBondsRoute : listPoliciesRoute;
      const { data, status } = await client.call(route, { signal, params: { projectId } });
      if (!('items' in data)) throw unexpectedAnswer(route.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSecurity(scope: ProjectScope, projectId: string, family: Family, id: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...familyKey(scope, projectId, family), id, 'detail'],
    queryFn: async ({ signal }): Promise<Security> => {
      const { data, status } = await (family === 'bonds'
        ? client.call(getBondRoute, { signal, params: { projectId, bondId: id } })
        : client.call(getPolicyRoute, { signal, params: { projectId, policyId: id } }));
      if (!('expiresOn' in data)) throw unexpectedAnswer(family, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Asked only for the money side, and kept no longer than the visit. */
export function useSecurityValue(
  scope: ProjectScope,
  projectId: string,
  family: Family,
  id: string,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...familyKey(scope, projectId, family), id, 'value'],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<AnyValue> => {
      const { data, status } = await (family === 'bonds'
        ? client.call(getBondValueRoute, { signal, params: { projectId, bondId: id } })
        : client.call(getPolicyValueRoute, { signal, params: { projectId, policyId: id } }));
      if (!('currency' in data)) throw unexpectedAnswer(family, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the family is read again. */
function useRefresh(scope: ProjectScope, projectId: string, family: Family) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: familyKey(scope, projectId, family) });
}

export function useCreateSecurity(scope: ProjectScope, projectId: string, family: Family) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId, family);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateBond | CreatePolicy): Promise<Security> => {
      const sent = { params: { projectId }, idempotencyKey: keyFor(['create', body]) };
      const { data, status } = await ('issuerName' in body
        ? client.call(createBondRoute, { ...sent, body })
        : client.call(createPolicyRoute, { ...sent, body }));
      if (!('expiresOn' in data)) throw unexpectedAnswer(family, status);
      return data;
    },
    onSettled: refresh,
  });
}

/** Moving the expiry later, or ending the record: one change at the version the form started from. */
export function useChangeSecurity(
  scope: ProjectScope,
  projectId: string,
  family: Family,
  id: string,
) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId, family);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      change,
      ifMatch,
    }: {
      change: ExtendSecurity | EndSecurity;
      ifMatch: number;
    }) => {
      const sent = { ifMatch, idempotencyKey: keyFor(['change', id, ifMatch, change]) };
      const bond = { ...sent, params: { projectId, bondId: id } };
      const policy = { ...sent, params: { projectId, policyId: id } };
      if ('status' in change) {
        await (family === 'bonds'
          ? client.call(endBondRoute, { ...bond, body: change })
          : client.call(endPolicyRoute, { ...policy, body: change }));
        return;
      }
      await (family === 'bonds'
        ? client.call(extendBondRoute, { ...bond, body: change })
        : client.call(extendPolicyRoute, { ...policy, body: change }));
    },
    onSettled: refresh,
  });
}

export function useSetSecurityValue(
  scope: ProjectScope,
  projectId: string,
  family: Family,
  id: string,
) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId, family);
  return useMutation({
    mutationFn: async ({ body, ifMatch }: { body: AnyValueInput; ifMatch?: number }) => {
      const version = ifMatch === undefined ? {} : { ifMatch };
      // The form is built from the family's own fields, and the server validates the shape again.
      await (family === 'bonds'
        ? client.call(putBondValueRoute, {
            ...version,
            params: { projectId, bondId: id },
            body,
          })
        : client.call(putPolicyValueRoute, {
            ...version,
            params: { projectId, policyId: id },
            body,
          }));
    },
    onSettled: refresh,
  });
}
