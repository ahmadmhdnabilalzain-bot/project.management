import {
  getDrawingRevisionFileRoute,
  getDrawingRoute,
  listAttachmentsRoute,
  listDrawingsRoute,
  type DrawingDetail,
  type DrawingRevision,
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
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { DISCIPLINE_CODES, disciplineOf } from './disciplines';
import { MIN_SEARCH_LENGTH, type RegisterFilters } from './register-filters';
import { REVISION_RECORD_TYPE } from './use-upload-drawings';

/**
 * How the server is to hand over a revision's file. `inline` needs `drawing:view`, so whoever may
 * open the register may read a sheet; `attachment` saves it and needs `drawing:download`.
 */
const VIEW = { disposition: 'inline' } as const satisfies DrawingFileQuery;
const DOWNLOAD = { disposition: 'attachment' } as const satisfies DrawingFileQuery;

/** Under the project's key, so it is dropped with the project's own answers. */
const drawingsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'drawings'] as const;

/** A sheet may stay open for hours on a tablet: whether it is still current is asked again. */
export const DETAIL_REFRESH_MS = 3 * 60_000;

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
      if (!('page' in data)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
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
      if (!('revisions' in data)) throw unexpectedAnswer(getDrawingRoute.operationId, status);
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
      if (!('url' in data)) throw unexpectedAnswer(getDrawingRevisionFileRoute.operationId, status);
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
      if (!('url' in data)) throw unexpectedAnswer(getDrawingRevisionFileRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * The newest upload of a work-in-progress revision, when the virus check refused it, and whether an
 * earlier file still stands. Asked only by the company that uploads the revision's files: nobody
 * else is told of another company's upload.
 */
export function useRefusedFile(
  user: ProjectScope & { readonly organisationId: string | null },
  projectId: string,
  drawing: DrawingDetail,
  revision: DrawingRevision | undefined,
): { readonly name: string; readonly hasFile: boolean } | undefined {
  const client = useApiClient();
  const asked =
    drawing.originatorOrgId === user.organisationId &&
    drawing.status !== 'void' &&
    revision?.container === 'wip'
      ? revision.id
      : undefined;
  const query = useQuery({
    queryKey: [...drawingsKey(user, projectId), 'files', asked],
    enabled: asked !== undefined,
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: REVISION_RECORD_TYPE, recordId: asked ?? '', limit: '10' },
      });
      if (!('items' in data)) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      const [newest, ...earlier] = data.items;
      return newest?.status === 'infected'
        ? { name: newest.filename, hasFile: earlier.some((file) => file.status === 'clean') }
        : null;
    },
  });
  return query.data ?? undefined;
}
