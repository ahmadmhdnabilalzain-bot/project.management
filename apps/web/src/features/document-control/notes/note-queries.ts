/** The notes of one revision of a drawing, read from and written to the API. */
import {
  deleteDrawingNoteRoute,
  listDrawingNotesRoute,
  putDrawingNoteLayerRoute,
  putDrawingNoteRoute,
  shareDrawingNoteRoute,
  type DrawingNoteLayer,
  type DrawingNotesResponse,
  type MarkupDocument,
} from '@pm/contracts';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import type { ApiClient } from '../../../api/client';
import { ApiError } from '../../../api/errors';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';
import type { Saved } from '../../submittals/markup/draft-store';

export interface NotedRevision {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

export const notesKey = (scope: ProjectScope, revision: NotedRevision) =>
  [
    ...projectQueryKeys.detail(scope, revision.projectId),
    'drawings',
    revision.drawingId,
    'notes',
    revision.revisionId,
  ] as const;

async function readNotes(
  client: ApiClient,
  revision: NotedRevision,
  signal?: AbortSignal,
): Promise<DrawingNotesResponse> {
  const { data, status } = await client.call(listDrawingNotesRoute, {
    params: { ...revision },
    ...(signal && { signal }),
  });
  if (!('canvasFileId' in data)) {
    throw unexpectedAnswer(listDrawingNotesRoute.operationId, status);
  }
  return data;
}

export const ownLayer = (notes: DrawingNotesResponse): DrawingNoteLayer | undefined =>
  notes.data.find((layer) => layer.layerId === notes.myDraftLayerId);

/** The caller's private layer as the draft store holds it. A version of 0: none yet. */
export function ownDraft(notes: DrawingNotesResponse): Saved {
  const mine = ownLayer(notes);
  return mine
    ? { rowVersion: mine.rowVersion ?? 0, annotations: mine.document.annotations }
    : { rowVersion: 0, annotations: [] };
}

export function useNotes(scope: ProjectScope, revision: NotedRevision, isEnabled: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: notesKey(scope, revision),
    enabled: isEnabled,
    queryFn: ({ signal }) => readNotes(client, revision, signal),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The layer the caller is writing, as the cache last heard it from the server. */
export const layerBeingWritten = (
  queries: QueryClient,
  scope: ProjectScope,
  revision: NotedRevision,
): string | null =>
  queries.getQueryData<DrawingNotesResponse>(notesKey(scope, revision))?.myDraftLayerId ?? null;

/**
 * How the private layer is read and replaced. A later save names the layer it read, because a new
 * layer starts at version 1 again (drawing-notes contract). Which layer that is lives in the query
 * cache: a draft store outlives the screen that made it.
 */
export function noteIo(
  client: ApiClient,
  queries: QueryClient,
  scope: ProjectScope,
  revision: NotedRevision,
) {
  const queryKey = notesKey(scope, revision);
  const fetched = () =>
    queries.query({
      queryKey,
      queryFn: ({ signal }) => readNotes(client, revision, signal),
      staleTime: 0,
    });
  const remember = (saved: DrawingNoteLayer) => {
    queries.setQueryData<DrawingNotesResponse>(
      queryKey,
      (old) =>
        old && {
          ...old,
          myDraftLayerId: saved.layerId,
          data: [
            ...old.data.filter(
              (layer) => layer.layerId !== saved.layerId && layer.layerId !== old.myDraftLayerId,
            ),
            saved,
          ],
        },
    );
  };

  /** The first save of a layer, or a later one of the layer that was read. */
  const put = async (document: MarkupDocument, rowVersion: number) => {
    const params = { ...revision };
    if (rowVersion === 0) {
      return client.call(putDrawingNoteRoute, { params, body: document });
    }
    const layerId = layerBeingWritten(queries, scope, revision) ?? (await fetched()).myDraftLayerId;
    // Shared or deleted elsewhere: the person chooses what becomes of what is on this screen.
    if (layerId === null) {
      throw new ApiError({
        code: 'STALE_VERSION',
        status: 409,
        message: 'The layer that was read is no longer there.',
        operation: putDrawingNoteLayerRoute.operationId,
      });
    }
    return client.call(putDrawingNoteLayerRoute, {
      params: { ...params, layerId },
      body: document,
      ifMatch: rowVersion,
    });
  };

  return {
    write: async (document: MarkupDocument, rowVersion: number) => {
      const { data, status } = await put(document, rowVersion);
      if (!('layerId' in data)) {
        throw unexpectedAnswer(putDrawingNoteRoute.operationId, status);
      }
      remember(data);
      return { ...data, rowVersion: data.rowVersion ?? 0, annotations: data.document.annotations };
    },
    read: async (): Promise<Saved> => ownDraft(await fetched()),
  };
}

export function shareNote(
  client: ApiClient,
  revision: NotedRevision,
  layer: { readonly layerId: string; readonly rowVersion: number; readonly key: string },
) {
  return client.call(shareDrawingNoteRoute, {
    params: { ...revision, layerId: layer.layerId },
    ifMatch: layer.rowVersion,
    idempotencyKey: layer.key,
  });
}

export function deleteNote(
  client: ApiClient,
  revision: NotedRevision,
  layer: { readonly layerId: string; readonly rowVersion: number },
) {
  return client.call(deleteDrawingNoteRoute, {
    params: { ...revision, layerId: layer.layerId },
    ifMatch: layer.rowVersion,
  });
}
