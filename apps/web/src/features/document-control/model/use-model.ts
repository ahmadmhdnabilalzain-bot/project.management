import {
  getDrawingModelPartRoute,
  getDrawingModelRoute,
  type DrawingModelState,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';

export type Model = NonNullable<DrawingModelState['model']>;

export interface RevisionOfDrawing {
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

/** Whether a revision's file is a 3D model, and how far its preparation is. */
export function useModel(
  scope: ProjectScope,
  { projectId, drawingId, revisionId }: RevisionOfDrawing,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [
      ...projectQueryKeys.detail(scope, projectId),
      'drawings',
      drawingId,
      'model',
      revisionId,
    ],
    enabled: revisionId !== '',
    queryFn: async ({ signal }): Promise<DrawingModelState> => {
      const params = { projectId, drawingId, revisionId };
      const { data, status } = await client.call(getDrawingModelRoute, { signal, params });
      if (!('model' in data)) {
        throw unexpectedAnswer(getDrawingModelRoute.operationId, status);
      }
      return data;
    },
  });
  const state = unlessRefused(query.data, query.error);
  return { ...query, model: state === undefined ? undefined : state.model };
}

/** Fetches one part over a link that lives a minute, so each part asks for its own. */
export function useModelPart({ projectId, drawingId, revisionId }: RevisionOfDrawing) {
  const client = useApiClient();
  return useCallback(
    async (part: number, signal: AbortSignal): Promise<ArrayBuffer> => {
      const params = { projectId, drawingId, revisionId, part: String(part) };
      const { data, status } = await client.call(getDrawingModelPartRoute, { signal, params });
      if (!('url' in data)) throw unexpectedAnswer(getDrawingModelPartRoute.operationId, status);
      // A signed link is its own credential.
      const response = await fetch(data.url, { credentials: 'omit', signal });
      if (!response.ok) throw new Error(`A part was not read (${String(response.status)}).`);
      return response.arrayBuffer();
    },
    [client, projectId, drawingId, revisionId],
  );
}
