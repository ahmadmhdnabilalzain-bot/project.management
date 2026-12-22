import {
  getDrawingRevisionFileRoute,
  getDrawingRoute,
  listDrawingsRoute,
  type DrawingDetail,
  type DrawingFile,
  type DrawingPage,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { API_CLIENT_ERROR, ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import type { RegisterFilters } from './register-filters';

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

/** An earlier answer survives only a failure that can pass by itself, never a refusal. */
const unlessRefused = <T>(data: T | undefined, error: unknown): T | undefined =>
  error && !isTransient(error) ? undefined : data;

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
        query: { ...filters, cursor: pageParam },
      });
      if (!('items' in data)) throw unexpected(listDrawingsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDrawing(scope: ProjectScope, projectId: string, drawingId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...drawingsKey(scope, projectId), drawingId],
    queryFn: async ({ signal }): Promise<DrawingDetail> => {
      const { data, status } = await client.call(getDrawingRoute, {
        signal,
        params: { projectId, drawingId },
      });
      if (!('revisions' in data)) throw unexpected(getDrawingRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** A fresh link each time: it expires, and the server records who asked. Never cached. */
export function useDrawingFile(projectId: string, drawingId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (revisionId: string): Promise<DrawingFile> => {
      const { data, status } = await client.call(getDrawingRevisionFileRoute, {
        params: { projectId, drawingId, revisionId },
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
  revisionId: string,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...drawingsKey(scope, projectId), drawingId, 'file', revisionId],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<DrawingFile> => {
      const { data, status } = await client.call(getDrawingRevisionFileRoute, {
        signal,
        params: { projectId, drawingId, revisionId },
      });
      if (!('url' in data)) throw unexpected(getDrawingRevisionFileRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
