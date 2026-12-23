import {
  getDrawingRevisionFileRoute,
  getDrawingRoute,
  listDrawingsRoute,
  type DrawingDetail,
  type DrawingFile,
  type DrawingFileQuery,
  type DrawingPage,
} from '@pm/contracts';
import {
  focusManager,
  noop,
  onlineManager,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { DISCIPLINE_CODES, disciplineOf } from './disciplines';
import { MIN_SEARCH_LENGTH, type RegisterFilters } from './register-filters';

/**
 * How the server is to hand over a revision's file. `inline` needs `drawing:view`, so whoever may
 * open the register may read a sheet; `attachment` saves it and needs `drawing:download`.
 */
const VIEW = { disposition: 'inline' } as const satisfies DrawingFileQuery;
const DOWNLOAD = { disposition: 'attachment' } as const satisfies DrawingFileQuery;

/** Under the project's key, so it is dropped with the project's own answers. */
const drawingsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'drawings'] as const;

function unexpected(operation: string, status: number): ApiError {
  return new ApiError({
    code: API_CLIENT_ERROR.unexpectedStatus,
    message: 'The call did not return the expected answer.',
    operation,
    status,
  });
}

/** A sheet may stay open for hours on a tablet: whether it is still current is asked again. */
export const DETAIL_REFRESH_MS = 3 * 60_000;

/** An earlier answer survives only a failure that can pass by itself, never a refusal. */
const unlessRefused = <T>(data: T | undefined, error: unknown): T | undefined =>
  error && !isTransient(error) ? undefined : data;

/** A project writes its own codes, so a discipline is asked for by every code we know it by. */
const disciplineCodes = (code: string | undefined): string | undefined => {
  const known = code === undefined ? undefined : disciplineOf(code);
  return known ? DISCIPLINE_CODES[known].join(',') : code;
};

/** The address keeps short names; the API takes them as `filter[...]` (conventions section 3). */
const apiFilters = ({ q, disciplineCode, drawingType, container }: RegisterFilters) => ({
  // One letter is not yet a search.
  q: q !== undefined && q.length >= MIN_SEARCH_LENGTH ? q : undefined,
  'filter[disciplineCode]': disciplineCodes(disciplineCode),
  'filter[drawingType]': drawingType,
  'filter[container]': container,
});

export function useDrawingRegister(
  scope: ProjectScope,
  projectId: string,
  filters: RegisterFilters,
) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...drawingsKey(scope, projectId), 'list', filters],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<DrawingPage> => {
      const { data, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query: { ...apiFilters(filters), cursor: pageParam },
      });
      if (!('page' in data)) throw unexpected(listDrawingsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDrawing(scope: ProjectScope, projectId: string, drawingId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const queryKey = [...drawingsKey(scope, projectId), drawingId];
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { readonly signal: AbortSignal }): Promise<DrawingDetail> => {
      const { data, status } = await client.call(getDrawingRoute, {
        signal,
        params: { projectId, drawingId },
        isBackground,
      });
      if (!('revisions' in data)) throw unexpected(getDrawingRoute.operationId, status);
      return data;
    };
  const query = useQuery<DrawingDetail>({ queryKey, queryFn: ask(false) });

  // Not `refetchInterval`: that asks as the person does, and an open page would never idle out.
  const askAgain = useEffectEvent(() => {
    // A hidden tab asks nothing: coming back to it asks.
    if (!focusManager.isFocused()) return;
    // The failure, if any, lands in the query's state like any other.
    void queryClient.query({ queryKey, queryFn: ask(true), staleTime: 0 }).catch(noop);
  });
  const isWatched = Boolean(query.data?.revisions.length);
  useEffect(() => {
    if (!isWatched) return undefined;
    const timer = setInterval(() => {
      askAgain();
    }, DETAIL_REFRESH_MS);
    const unsubscribe = onlineManager.subscribe((isOnline) => {
      if (isOnline) askAgain();
    });
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [isWatched, drawingId]);
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** A fresh link each time: it expires, and the server records who asked. Never cached. */
export function useDrawingFile(projectId: string, drawingId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (revisionId: string): Promise<DrawingFile> => {
      const { data, status } = await client.call(getDrawingRevisionFileRoute, {
        params: { projectId, drawingId, revisionId },
        query: DOWNLOAD,
      });
      if (!('url' in data)) throw unexpected(getDrawingRevisionFileRoute.operationId, status);
      return data;
    },
  });
}

/**
 * The link the viewer reads the sheet from. It expires, so it is kept only as long as the page
 * shows it, and not asked for again while it does.
 */
export function useSheetLink(
  scope: ProjectScope,
  projectId: string,
  drawingId: string,
  revision: { readonly id: string; readonly container: string },
) {
  const client = useApiClient();
  const query = useQuery({
    // Superseding a revision changes which file it gives, so its state is part of the key.
    queryKey: [
      ...drawingsKey(scope, projectId),
      drawingId,
      'file',
      revision.id,
      revision.container,
    ],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<DrawingFile> => {
      const { data, status } = await client.call(getDrawingRevisionFileRoute, {
        signal,
        params: { projectId, drawingId, revisionId: revision.id },
        query: VIEW,
      });
      if (!('url' in data)) throw unexpected(getDrawingRevisionFileRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
