/** The layers and comments of one revision, read from and written to the API. */
import {
  createReviewCommentRoute,
  deleteMarkupLayerRoute,
  deleteReviewCommentRoute,
  listMarkupLayersRoute,
  listReviewCommentsRoute,
  putMarkupLayerRoute,
  updateReviewCommentRoute,
  type CommentAnchor,
  type MarkupDocument,
  type MarkupLayer,
  type MarkupLayersResponse,
  type ReviewComment,
  type ReviewCommentsResponse,
} from '@pm/contracts';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import type { ApiClient } from '../../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';
import type { Saved } from './draft-store';

export interface Revision {
  readonly projectId: string;
  readonly submittalId: string;
  readonly revisionNo: number;
}

const params = ({ projectId, submittalId, revisionNo }: Revision) => ({
  projectId,
  submittalId,
  revisionNo: String(revisionNo),
});

/** Under the project's submittals, so that a decision reads them again. */
const markupKey = (scope: ProjectScope, { projectId, submittalId, revisionNo }: Revision) =>
  [
    ...projectQueryKeys.detail(scope, projectId),
    'submittals',
    'markup',
    submittalId,
    revisionNo,
  ] as const;

async function readLayers(
  client: ApiClient,
  revision: Revision,
  fileId: string,
  signal?: AbortSignal,
): Promise<MarkupLayersResponse> {
  const { data, status } = await client.call(listMarkupLayersRoute, {
    params: { ...params(revision), fileId },
    ...(signal && { signal }),
  });
  if (!('canvasFileId' in data)) {
    throw unexpectedAnswer(listMarkupLayersRoute.operationId, status);
  }
  return data;
}

/** The caller's own open draft in an answer, as the store holds it. A version of 0: none yet. */
export function ownDraft(layers: MarkupLayersResponse): Saved {
  const mine = layers.data.find((layer) => layer.layerId === layers.myDraftLayerId);
  return mine
    ? { rowVersion: mine.rowVersion ?? 0, annotations: mine.document.annotations }
    : { rowVersion: 0, annotations: [] };
}

export function useLayers(
  client: ApiClient,
  scope: ProjectScope,
  revision: Revision,
  fileIds: readonly string[],
) {
  return useQueries({
    queries: fileIds.map((fileId) => ({
      queryKey: [...markupKey(scope, revision), 'layers', fileId],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readLayers(client, revision, fileId, signal),
    })),
  });
}

export function draftIo(client: ApiClient, revision: Revision, fileId: string) {
  return {
    write: async (document: MarkupDocument, rowVersion: number): Promise<Saved & MarkupLayer> => {
      const { data, status } = await client.call(putMarkupLayerRoute, {
        params: { ...params(revision), fileId },
        body: document,
        ...(rowVersion > 0 && { ifMatch: rowVersion }),
      });
      if (!('layerId' in data)) {
        throw unexpectedAnswer(putMarkupLayerRoute.operationId, status);
      }
      return { ...data, rowVersion: data.rowVersion ?? 0, annotations: data.document.annotations };
    },
    read: async (): Promise<Saved> => ownDraft(await readLayers(client, revision, fileId)),
  };
}

export function useComments(
  client: ApiClient,
  scope: ProjectScope,
  revision: Revision,
  isEnabled: boolean,
) {
  const query = useQuery({
    queryKey: [...markupKey(scope, revision), 'comments'],
    enabled: isEnabled,
    queryFn: async ({ signal }): Promise<ReviewCommentsResponse> => {
      const { data, status } = await client.call(listReviewCommentsRoute, {
        signal,
        params: params(revision),
      });
      if (!('editable' in data)) {
        throw unexpectedAnswer(listReviewCommentsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCommentCommands(client: ApiClient, scope: ProjectScope, revision: Revision) {
  const queries = useQueryClient();
  const onSettled = () =>
    queries.invalidateQueries({ queryKey: [...markupKey(scope, revision), 'comments'] });

  const add = useMutation({
    mutationFn: async ({
      key,
      accepted,
      ...body
    }: {
      body: string;
      lang: 'en' | 'ar';
      anchor: CommentAnchor;
      /** Belongs to the comment, so that sending it again makes no second one. */
      key: string;
      /** Runs even when the page has been left in the meantime. */
      accepted: () => void;
    }): Promise<void> => {
      await client.call(createReviewCommentRoute, {
        params: params(revision),
        body,
        idempotencyKey: key,
      });
      accepted();
    },
    onSettled,
  });
  const change = useMutation({
    mutationFn: async ({
      comment,
      body,
    }: {
      comment: ReviewComment;
      body: string;
    }): Promise<void> => {
      await client.call(updateReviewCommentRoute, {
        params: { ...params(revision), commentId: comment.commentId },
        body: { body },
        ifMatch: comment.rowVersion ?? 0,
      });
    },
    onSettled,
  });
  const remove = useMutation({
    mutationFn: async (comment: ReviewComment): Promise<void> => {
      await client.call(deleteReviewCommentRoute, {
        params: { ...params(revision), commentId: comment.commentId },
        ifMatch: comment.rowVersion ?? 0,
      });
    },
    onSettled,
  });
  /** A colleague's draft layer, so that nothing is sealed that the company does not stand by. */
  const removeLayer = useMutation({
    mutationFn: async ({ fileId, layer }: { fileId: string; layer: MarkupLayer }) => {
      await client.call(deleteMarkupLayerRoute, {
        params: { ...params(revision), fileId, layerId: layer.layerId },
        ifMatch: layer.rowVersion ?? 0,
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: markupKey(scope, revision) }),
  });
  return { add, change, remove, removeLayer };
}
