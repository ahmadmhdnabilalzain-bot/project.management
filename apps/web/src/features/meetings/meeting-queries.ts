import {
  addAgendaItemRoute,
  assignActionNowRoute,
  cancelMeetingRoute,
  closeMeetingRoute,
  createMeetingSeriesRoute,
  endMeetingSeriesRoute,
  getMeetingMinutesRoute,
  getMeetingRoute,
  issueAgendaRoute,
  listMeetingsRoute,
  meetingChoicesRoute,
  openMeetingRoute,
  recordAttendanceRoute,
  rescheduleMeetingRoute,
  type AddAgendaItemRequest,
  type AssignActionNowRequest,
  type CreateMeetingSeriesRequest,
  type MeetingListResponse,
  type MeetingMinutesResponse,
  type MeetingPageResponse,
  type RecordAttendanceRequest,
  type RescheduleMeetingRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const meetingsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meetings'] as const;

export interface MeetingListFilter {
  readonly from?: string | undefined;
  readonly seriesId?: string | undefined;
}

export function useMeetingList(scope: ProjectScope, projectId: string, filter: MeetingListFilter) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...meetingsKey(scope, projectId), 'list', filter],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<MeetingListResponse> => {
      const { data, status } = await client.call(listMeetingsRoute, {
        signal,
        params: { projectId },
        query: { from: filter.from, seriesId: filter.seriesId, cursor: pageParam },
      });
      if (!('items' in data)) throw unexpectedAnswer(listMeetingsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useMeeting(scope: ProjectScope, projectId: string, meetingId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...meetingsKey(scope, projectId), meetingId],
    queryFn: async ({ signal }): Promise<MeetingPageResponse> => {
      const { data, status } = await client.call(getMeetingRoute, {
        signal,
        params: { projectId, meetingId },
      });
      if (!('actions' in data)) throw unexpectedAnswer(getMeetingRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** What the caller may see and do with the minutes; read only once the meeting has begun. */
export function useMeetingMinutes(
  scope: ProjectScope,
  projectId: string,
  meetingId: string,
  isBegun: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...meetingsKey(scope, projectId), meetingId, 'minutes'],
    enabled: isBegun,
    queryFn: async ({ signal }): Promise<MeetingMinutesResponse> => {
      const { data, status } = await client.call(getMeetingMinutesRoute, {
        signal,
        params: { projectId, meetingId },
      });
      if (!('carriedActions' in data)) {
        throw unexpectedAnswer(getMeetingMinutesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** One line assigned now. The same line on the same draft is sent under the same key. */
export function useAssignNow(scope: ProjectScope, projectId: string, meetingId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      body,
      draftVersion,
    }: {
      readonly body: AssignActionNowRequest;
      readonly draftVersion: number;
    }): Promise<void> => {
      await client.call(assignActionNowRoute, {
        params: { projectId, meetingId },
        idempotencyKey: keyFor([body, meetingId, draftVersion]),
        body,
      });
    },
    onSettled: refresh,
  });
}

export function useMeetingChoices(scope: ProjectScope, projectId: string, isNeeded = true) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...meetingsKey(scope, projectId), 'choices'],
    enabled: isNeeded,
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(meetingChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('companies' in data)) {
        throw unexpectedAnswer(meetingChoicesRoute.operationId, status);
      }
      return data;
    },
  });
}

/** Whatever a change answers, what is on screen is read again: it may have moved on. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: meetingsKey(scope, projectId) });
}

export function useCreateSeries(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateMeetingSeriesRequest): Promise<{ readonly id: string }> => {
      const { data, status } = await client.call(createMeetingSeriesRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['create', body]),
      });
      if (!('seriesId' in data)) {
        throw unexpectedAnswer(createMeetingSeriesRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export type MeetingCommandInput =
  | { readonly command: 'issueAgenda' | 'open' | 'close' }
  | { readonly command: 'cancel'; readonly reason: string }
  | { readonly command: 'reschedule'; readonly body: RescheduleMeetingRequest }
  | { readonly command: 'addAgendaItem'; readonly body: AddAgendaItemRequest }
  | { readonly command: 'endSeries'; readonly reason: string };

const PLAIN = {
  issueAgenda: issueAgendaRoute,
  open: openMeetingRoute,
  close: closeMeetingRoute,
} as const;

/** One command on the meeting as it was read: its version goes with it. */
export function useMeetingCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      meeting,
      ...input
    }: MeetingCommandInput & { readonly meeting: MeetingPageResponse }): Promise<void> => {
      const params = { projectId, meetingId: meeting.id, seriesId: meeting.seriesId };
      const isSeries = input.command === 'endSeries';
      const ifMatch = isSeries ? meeting.seriesRowVersion : meeting.rowVersion;
      const idempotencyKey = keyFor([input, meeting.id, ifMatch]);
      const options = { params, ifMatch, idempotencyKey };
      switch (input.command) {
        case 'cancel':
          await client.call(cancelMeetingRoute, { ...options, body: { reason: input.reason } });
          return;
        case 'reschedule':
          await client.call(rescheduleMeetingRoute, { ...options, body: input.body });
          return;
        case 'addAgendaItem':
          await client.call(addAgendaItemRoute, { ...options, body: input.body });
          return;
        case 'endSeries':
          await client.call(endMeetingSeriesRoute, { ...options, body: { reason: input.reason } });
          return;
        default:
          await client.call(PLAIN[input.command], { ...options, body: {} });
      }
    },
    onSettled: refresh,
  });
}

export function useRecordAttendance(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      meeting,
      body,
    }: {
      readonly meeting: MeetingPageResponse;
      readonly body: RecordAttendanceRequest;
    }): Promise<void> => {
      await client.call(recordAttendanceRoute, {
        params: { projectId, meetingId: meeting.id },
        ifMatch: meeting.rowVersion,
        body,
      });
    },
    onSettled: refresh,
  });
}
