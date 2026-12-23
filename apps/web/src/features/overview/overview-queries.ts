import {
  getProgressOverviewRoute,
  listDrawingsRoute,
  listSubmittalsRoute,
  MAX_SUBMITTAL_LIST_LIMIT,
  type DrawingPage,
  type ProgressOverview,
  type SubmittalListResponse,
  type SubmittalResponse,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

/** Beyond this many pages a total is not known, and none is shown. */
export const MAX_REGISTER_PAGES = 5;

export interface Register {
  readonly rows: readonly SubmittalResponse[];
  /** False when pages were left unread: nothing may then be counted. */
  readonly isComplete: boolean;
}

/** The whole register, or what of it waits for the caller's company. */
export function useWholeRegister(
  scope: ProjectScope,
  projectId: string,
  { waitingOnMe, enabled }: { readonly waitingOnMe: boolean; readonly enabled: boolean },
) {
  const client = useApiClient();
  const query = useQuery({
    // Under the register's key, so a change to a submittal reads these again.
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'submittals', 'overview', waitingOnMe],
    enabled,
    queryFn: async ({ signal }): Promise<Register> => {
      const rows: SubmittalResponse[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_REGISTER_PAGES; page += 1) {
        const answer: RouteResult<typeof listSubmittalsRoute> = await client.call(
          listSubmittalsRoute,
          {
            signal,
            params: { projectId },
            query: {
              'filter[waitingOn]': waitingOnMe ? 'me' : undefined,
              limit: String(MAX_SUBMITTAL_LIST_LIMIT),
              cursor: cursor ?? undefined,
            },
          },
        );
        // The client has already held the body against the route's schema for its status.
        if (answer.status !== 200) {
          throw unexpectedAnswer(listSubmittalsRoute.operationId, answer.status);
        }
        const body: SubmittalListResponse = answer.data;
        rows.push(...body.data);
        cursor = body.page.nextCursor;
        if (cursor === null) return { rows, isComplete: true };
      }
      return { rows, isComplete: false };
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The first page of the drawing register, which lists the most recently updated first. */
export function useLatestDrawings(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'drawings', 'overview'],
    enabled,
    queryFn: async ({ signal }): Promise<DrawingPage> => {
      const { data, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query: { limit: '200' },
      });
      if (!('page' in data)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useProgressOverview(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'progress', 'overview'],
    enabled,
    queryFn: async ({ signal }): Promise<ProgressOverview> => {
      const { data, status } = await client.call(getProgressOverviewRoute, {
        signal,
        params: { projectId },
      });
      // The client has already held the body against the route's schema for its status.
      if (status !== 200) throw unexpectedAnswer(getProgressOverviewRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
