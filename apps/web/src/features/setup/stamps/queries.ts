import {
  stampRoutes,
  type AddStampVersion,
  type CreateStamp,
  type RevokeStamp,
  type Stamp,
  type StampCandidates,
  type StampList,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import type { ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';

const stampsKey = ({ identityId, organisationId }: ProjectScope) =>
  ['company-stamps', identityId, organisationId] as const;

export function useStamps(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...stampsKey(scope), 'list'],
    queryFn: async ({ signal }): Promise<StampList['items']> => {
      const { data, status } = await client.call(stampRoutes.list, { signal });
      if (!('items' in data)) throw unexpectedAnswer(stampRoutes.list.operationId, status);
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useStampCandidates(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...stampsKey(scope), 'candidates'],
    queryFn: async ({ signal }): Promise<StampCandidates['items']> => {
      const { data, status } = await client.call(stampRoutes.candidates, { signal });
      if (!('items' in data)) throw unexpectedAnswer(stampRoutes.candidates.operationId, status);
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type StampChange =
  | { readonly kind: 'addVersion'; readonly body: AddStampVersion }
  | { readonly kind: 'activate' }
  | { readonly kind: 'revoke'; readonly body: RevokeStamp }
  | { readonly kind: 'revokeVersion'; readonly versionNo: number; readonly body: RevokeStamp }
  | { readonly kind: 'authorise'; readonly userId: string; readonly roleLabel: string }
  | { readonly kind: 'remove'; readonly userId: string };

/** Whatever a change answers, the list is read again: a refusal may mean the stamp moved on. */
function useRefresh(scope: ProjectScope) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: stampsKey(scope) });
}

export function useCreateStamp(scope: ProjectScope) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateStamp): Promise<void> => {
      await client.call(stampRoutes.create, {
        body,
        idempotencyKey: keyFor(['company-stamp', body]),
      });
    },
    onSettled: useRefresh(scope),
  });
}

/** One change to one stamp, against the version the person saw. */
export function useStampChange(scope: ProjectScope, stamp: Stamp) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (change: StampChange): Promise<void> => {
      const params = { stampId: stamp.id };
      const ifMatch = stamp.rowVersion;
      switch (change.kind) {
        case 'addVersion':
          await client.call(stampRoutes.addVersion, { params, ifMatch, body: change.body });
          return;
        case 'activate':
          await client.call(stampRoutes.activate, { params, ifMatch });
          return;
        case 'revoke':
          await client.call(stampRoutes.revoke, { params, ifMatch, body: change.body });
          return;
        case 'revokeVersion':
          await client.call(stampRoutes.revokeVersion, {
            params: { ...params, versionNo: String(change.versionNo) },
            ifMatch,
            body: change.body,
          });
          return;
        case 'authorise':
          await client.call(stampRoutes.authorise, {
            params,
            ifMatch,
            body: { userId: change.userId, roleLabel: change.roleLabel },
          });
          return;
        case 'remove':
          await client.call(stampRoutes.removeSignatory, {
            params: { ...params, userId: change.userId },
            ifMatch,
          });
      }
    },
    onSettled: useRefresh(scope),
  });
}
