import {
  type ActionCheckRequest,
  getMeetingActionRoute,
  listMeetingActionsRoute,
  recordActionCheckRoute,
  reportActionDoneRoute,
  type MeetingActionDetailResponse,
  type MeetingActionListResponse,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { FILTERS, type RegisterView } from './register-view';

/** Under the project's key, so it is dropped with the project's own answers. */
const actionsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meeting-actions'] as const;

export function useActions(scope: ProjectScope, projectId: string, view: RegisterView) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...actionsKey(scope, projectId), 'list', view],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<MeetingActionListResponse> => {
      const { data, status } = await client.call(listMeetingActionsRoute, {
        signal,
        params: { projectId },
        query: { ...FILTERS[view.view ?? 'do'], cursor: pageParam },
      });
      if (!('items' in data)) throw unexpectedAnswer(listMeetingActionsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useAction(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...actionsKey(scope, projectId), actionId],
    queryFn: async ({ signal }): Promise<MeetingActionDetailResponse> => {
      const { data, status } = await client.call(getMeetingActionRoute, {
        signal,
        params: { projectId, actionId },
      });
      if (!('checks' in data)) throw unexpectedAnswer(getMeetingActionRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type Step =
  | { readonly step: 'reportDone'; readonly body: { readonly note: string } }
  | { readonly step: 'check'; readonly body: ActionCheckRequest };

/** Sent against the version the person was looking at; the page is read again either way. */
export function useActionStep(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ rowVersion, ...command }: Step & { readonly rowVersion: number }) => {
      const options = {
        params: { projectId, actionId },
        ifMatch: rowVersion,
        idempotencyKey: keyFor([command.step, actionId, rowVersion, command.body]),
      };
      await (command.step === 'check'
        ? client.call(recordActionCheckRoute, { ...options, body: command.body })
        : client.call(reportActionDoneRoute, { ...options, body: command.body }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: actionsKey(scope, projectId) }),
  });
}
