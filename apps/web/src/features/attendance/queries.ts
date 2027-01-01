import {
  absentRoute,
  cosignEntryRoute,
  headcountRoute,
  lateRoute,
  musterRoute,
  presenceRoute,
  reviewQueueRoute,
  type Absent,
  type AttendanceEventList,
  type CosignRequest,
  type Headcount,
  type Late,
  type Muster,
  type Presence,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const PAGE = '50';
/** People walk through a gate all day: an open page reads again each minute. */
const REFRESH_MS = 60_000;

/** Under the project's key, so it is dropped with the project's own answers. */
const attendanceKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'attendance'] as const;

export function useHeadcount(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...attendanceKey(scope, projectId), 'headcount'],
    refetchInterval: REFRESH_MS,
    queryFn: async ({ signal }): Promise<Headcount> => {
      const { data, status } = await client.call(headcountRoute, {
        signal,
        params: { projectId },
      });
      if (!('companies' in data)) throw unexpectedAnswer(headcountRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useOnSite(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...attendanceKey(scope, projectId), 'presence'],
    refetchInterval: REFRESH_MS,
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<Presence> => {
      const { data, status } = await client.call(presenceRoute, {
        signal,
        params: { projectId },
        query: { limit: PAGE, ...(pageParam === '' ? {} : { cursor: pageParam }) },
      });
      if (!('page' in data)) throw unexpectedAnswer(presenceRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useMuster(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...attendanceKey(scope, projectId), 'muster'],
    refetchInterval: REFRESH_MS,
    queryFn: async ({ signal }): Promise<Muster> => {
      const { data, status } = await client.call(musterRoute, { signal, params: { projectId } });
      if (!('accountedFor' in data)) throw unexpectedAnswer(musterRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** `day` empty: today, as the server counts it. */
export function useLate(scope: ProjectScope, projectId: string, day: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...attendanceKey(scope, projectId), 'late', day],
    queryFn: async ({ signal }): Promise<Late> => {
      const { data, status } = await client.call(lateRoute, {
        signal,
        params: { projectId },
        query: day === '' ? {} : { day },
      });
      if (!('lateAfter' in data)) throw unexpectedAnswer(lateRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useAbsent(scope: ProjectScope, projectId: string, day: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...attendanceKey(scope, projectId), 'absent', day],
    queryFn: async ({ signal }): Promise<Absent> => {
      const { data, status } = await client.call(absentRoute, {
        signal,
        params: { projectId },
        query: day === '' ? {} : { day },
      });
      if (!('absentAt' in data)) throw unexpectedAnswer(absentRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useReviewQueue(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...attendanceKey(scope, projectId), 'review'],
    refetchInterval: REFRESH_MS,
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<AttendanceEventList> => {
      const { data, status } = await client.call(reviewQueueRoute, {
        signal,
        params: { projectId },
        query: { limit: PAGE, ...(pageParam === '' ? {} : { cursor: pageParam }) },
      });
      if (!('page' in data)) throw unexpectedAnswer(reviewQueueRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Confirm or refuse one entry. Whatever the answer, the attendance pages are read again. */
export function useCosign(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const cache = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      eventId,
      body,
    }: {
      readonly eventId: string;
      readonly body: CosignRequest;
    }): Promise<void> => {
      await client.call(cosignEntryRoute, {
        params: { projectId, eventId },
        body,
        idempotencyKey: keyFor([eventId, body]),
      });
    },
    onSettled: () => cache.invalidateQueries({ queryKey: attendanceKey(scope, projectId) }),
  });
}
