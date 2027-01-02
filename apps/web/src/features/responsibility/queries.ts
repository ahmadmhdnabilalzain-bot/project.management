import {
  changeResponsibilityRoute,
  createResponsibilityRoute,
  getResponsibilityDirectoryRoute,
  listResponsibilityRoute,
  retireResponsibilityRoute,
  type ResponsibilityDirectory,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useRef } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import type { Change } from './changes';

const PAGE = '50';

export interface ListView {
  readonly status: 'active' | 'retired';
  /** Empty: every purpose. */
  readonly kind: '' | 'blocker_holder' | 'escalation_contact' | 'default_reviewer';
}

const moduleKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'responsibility'] as const;

export function useResponsibilityList(scope: ProjectScope, projectId: string, view: ListView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...moduleKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }) => {
      const { status, data } = await client.call(listResponsibilityRoute, {
        signal,
        params: { projectId },
        query: {
          status: view.status,
          limit: PAGE,
          ...(view.kind === '' ? {} : { kind: view.kind }),
          ...(pageParam === '' ? {} : { cursor: pageParam }),
        },
      });
      if (!('page' in data)) {
        throw unexpectedAnswer(listResponsibilityRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** `placeSearch`: empty for the whole directory, else the places it finds are listed. */
export function useResponsibilityDirectory(
  scope: ProjectScope,
  projectId: string,
  placeSearch = '',
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...moduleKey(scope, projectId), 'directory', placeSearch],
    queryFn: async ({ signal }): Promise<ResponsibilityDirectory> => {
      const { status, data } = await client.call(getResponsibilityDirectoryRoute, {
        signal,
        params: { projectId },
        query: placeSearch === '' ? {} : { placeSearch },
      });
      if (!('companies' in data)) {
        throw unexpectedAnswer(getResponsibilityDirectoryRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** One change, then the module is read again whatever the answer was. */
export function useResponsibilityChange(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keyFor = useOperationKey();
  // What was done is done: the same entry asked for again afterwards is a new operation.
  const done = useRef(0);
  return useMutation({
    onSuccess: () => {
      done.current += 1;
    },
    mutationFn: async (change: Change): Promise<void> => {
      const ok = (status: number, operation: string) => {
        if (status >= 300) throw unexpectedAnswer(operation, status);
      };
      switch (change.type) {
        case 'add': {
          const { status } = await client.call(createResponsibilityRoute, {
            params: { projectId },
            body: change.body,
            idempotencyKey: keyFor([projectId, done.current, change]),
          });
          ok(status, createResponsibilityRoute.operationId);
          return;
        }
        case 'edit': {
          const { status } = await client.call(changeResponsibilityRoute, {
            params: { projectId, rowId: change.rowId },
            body: change.body,
            ifMatch: change.rowVersion,
          });
          ok(status, changeResponsibilityRoute.operationId);
          return;
        }
        case 'retire': {
          const { status } = await client.call(retireResponsibilityRoute, {
            params: { projectId, rowId: change.rowId },
            body: { reason: change.reason },
            ifMatch: change.rowVersion,
            idempotencyKey: keyFor([projectId, done.current, change]),
          });
          ok(status, retireResponsibilityRoute.operationId);
        }
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: moduleKey(scope, projectId) }),
  });
}
