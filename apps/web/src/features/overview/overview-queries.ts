import {
  getProgressOverviewRoute,
  getProjectContractDatesRoute,
  listMeetingsRoute,
  DRAWING_CONTAINERS,
  listDrawingsRoute,
  listSubmittalsRoute,
  MAX_SUBMITTAL_LIST_LIMIT,
  type ContractDatesView,
  type DrawingPage,
  type MeetingListResponse,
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

function useDrawingPage(
  scope: ProjectScope,
  projectId: string,
  part: 'register' | 'openable',
  query: Readonly<Record<string, string>>,
  enabled: boolean,
) {
  const client = useApiClient();
  const result = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'drawings', 'overview', part],
    enabled,
    queryFn: async ({ signal }): Promise<DrawingPage> => {
      const { data, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query,
      });
      if (!('page' in data)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
      return data;
    },
  });
  return { ...result, data: unlessRefused(result.data, result.error) };
}

/** The first page of the drawing register, which lists the most recently updated first. */
export function useLatestDrawings(scope: ProjectScope, projectId: string, enabled: boolean) {
  return useDrawingPage(scope, projectId, 'register', { limit: '200' }, enabled);
}

/** The latest drawings of which the reader holds at least one revision. */
export function useOpenableDrawings(scope: ProjectScope, projectId: string, enabled: boolean) {
  // Not the archived: the server gives no file for a withdrawn revision.
  const containers = DRAWING_CONTAINERS.filter((container) => container !== 'archived');
  const query = { limit: '4', 'filter[container]': containers.join(',') };
  return useDrawingPage(scope, projectId, 'openable', query, enabled);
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

/** The completion date of the project's main contract, adjusted as it stands today. */
export function useCompletionDate(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'contract-dates'],
    enabled,
    queryFn: async ({ signal }) => {
      const answer: RouteResult<typeof getProjectContractDatesRoute> = await client.call(
        getProjectContractDatesRoute,
        { signal, params: { projectId } },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(getProjectContractDatesRoute.operationId, answer.status);
      }
      const dates: ContractDatesView = answer.data;
      return dates.currentCompletionDate;
    },
  });
}

/** How far back the last meeting is looked for: one page then holds them all. */
const MEETING_DAYS = 45;

/** The date of the latest meeting held, of those the caller's company is on; the list is oldest first. */
export function useLastMeeting(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'meetings', 'last'],
    enabled,
    queryFn: async ({ signal }) => {
      const from = new Date(Date.now() - MEETING_DAYS * 86_400_000).toISOString().slice(0, 10);
      const answer: RouteResult<typeof listMeetingsRoute> = await client.call(listMeetingsRoute, {
        signal,
        params: { projectId },
        query: { status: 'held', from, limit: '200' },
      });
      if (answer.status !== 200) {
        throw unexpectedAnswer(listMeetingsRoute.operationId, answer.status);
      }
      const list: MeetingListResponse = answer.data;
      // A page short of the end does not hold the latest one.
      return list.nextCursor === null ? (list.items.at(-1)?.date ?? null) : null;
    },
  });
}
