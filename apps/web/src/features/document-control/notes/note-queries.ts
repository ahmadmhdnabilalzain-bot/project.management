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
    ? {
        layerId: mine.layerId,
        rowVersion: mine.rowVersion ?? 0,
        annotations: mine.document.annotations,
      }
    : { layerId: null, rowVersion: 0, annotations: [] };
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

/**
 * Takes a layer that was shared or deleted out of the cache as the caller's private one. An answer
 * asked for before that is not let put it back.
 */
export async function forgetOwnLayer(
  queries: QueryClient,
  queryKey: ReturnType<typeof notesKey>,
  layerId: string | null | undefined,
) {
  await queries.cancelQueries({ queryKey });
  queries.setQueryData<DrawingNotesResponse>(
    queryKey,
    (old) =>
      old &&
      (old.myDraftLayerId === layerId
        ? {
            ...old,
            myDraftLayerId: null,
            data: old.data.filter((layer) => layer.layerId !== layerId),
          }
        : old),
  );
}

/**
 * How the private layer is read and replaced. A later save names the layer its marks were read
 * from, because a new layer starts at version 1 again (drawing-notes contract).
 */
export function noteIo(
  client: ApiClient,
  queries: QueryClient,
  scope: ProjectScope,
  revision: NotedRevision,
) {
  const queryKey = notesKey(scope, revision);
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

  return {
    write: async (document: MarkupDocument, rowVersion: number, layerId?: string | null) => {
      const params = { ...revision };
      const { data, status } = layerId
        ? await client.call(putDrawingNoteLayerRoute, {
            params: { ...params, layerId },
            body: document,
            ifMatch: rowVersion,
          })
        : await client.call(putDrawingNoteRoute, { params, body: document });
      if (!('layerId' in data)) {
        throw unexpectedAnswer(putDrawingNoteRoute.operationId, status);
      }
      // An answer asked for before this save would put the older marks back.
      await queries.cancelQueries({ queryKey });
      remember(data);
      return {
        ...data,
        rowVersion: data.rowVersion ?? 0,
        annotations: data.document.annotations,
      };
    },
    read: async (): Promise<Saved> =>
      ownDraft(
        await queries.query({
          queryKey,
          queryFn: ({ signal }) => readNotes(client, revision, signal),
          staleTime: 0,
        }),
      ),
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
