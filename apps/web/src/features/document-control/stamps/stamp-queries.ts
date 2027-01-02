import {
  drawingStampImageRoute,
  drawingStampListSchema,
  listDrawingStampsRoute,
  placeDrawingStampRoute,
  type DrawingStampList,
  type PlaceDrawingStamp,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';

/** The server reads and draws the whole file to check the place, which takes longer. */
const PLACE_TIMEOUT_MS = 60_000;

export interface StampedRevision {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly drawingId: string;
  /** Left out: there is no sheet that could carry a stamp. */
  readonly revisionId: string | undefined;
}

const stampsKey = ({ scope, projectId, drawingId, revisionId }: StampedRevision) => [
  ...projectQueryKeys.detail(scope, projectId),
  'drawings',
  drawingId,
  'stamps',
  revisionId,
];

export function useStampList(sheet: StampedRevision) {
  const client = useApiClient();
  const { projectId, drawingId, revisionId } = sheet;
  const query = useQuery({
    queryKey: stampsKey(sheet),
    enabled: revisionId !== undefined,
    queryFn: async ({ signal }): Promise<DrawingStampList> => {
      const { data, status } = await client.call(listDrawingStampsRoute, {
        signal,
        params: { projectId, drawingId, revisionId: revisionId ?? '' },
      });
      if (status !== 200) throw unexpectedAnswer(listDrawingStampsRoute.operationId, status);
      return drawingStampListSchema.parse(data);
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function usePlaceStamp(sheet: StampedRevision) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  const { projectId, drawingId, revisionId } = sheet;
  // The same words after a success are a new request.
  const placed = useRef(0);
  return useMutation({
    mutationFn: async (body: PlaceDrawingStamp): Promise<void> => {
      await client.call(placeDrawingStampRoute, {
        params: { projectId, drawingId, revisionId: revisionId ?? '' },
        body,
        timeoutMs: PLACE_TIMEOUT_MS,
        idempotencyKey: keyFor([revisionId, body, placed.current]),
      });
      placed.current += 1;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: stampsKey(sheet) }),
  });
}

/** The page's content security policy takes pictures from `data:` addresses, never `blob:`. */
const asDataAddress = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(reader.result as string);
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('The picture could not be read.'));
    };
    reader.readAsDataURL(blob);
  });

/** The picture of a placed stamp. It never changes, so it is read once. */
export function useStampPicture(sheet: StampedRevision, stampPlacementId: string) {
  const client = useApiClient();
  const { projectId, drawingId, revisionId } = sheet;
  return useQuery({
    queryKey: [...stampsKey(sheet), stampPlacementId, 'picture'],
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<string> => {
      const { blob } = await client.file(drawingStampImageRoute, {
        signal,
        params: { projectId, drawingId, revisionId: revisionId ?? '', stampPlacementId },
      });
      return asDataAddress(blob);
    },
  });
}
