import {
  confirmDrawingConversionRoute,
  getDrawingConversionRoute,
  type DrawingConversionState,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { useOperationKey } from '../../api/use-operation-key';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

export type Conversion = NonNullable<DrawingConversionState['conversion']>;

/** Whether this revision's PDF was made from a drawing file, and how that went. */
export function useConversion(
  scope: ProjectScope,
  projectId: string,
  drawingId: string,
  /** `undefined` while the drawing has no revision to show: nothing is asked. */
  revisionId: string | undefined,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const keyFor = useOperationKey();
  const drawingKey = [...projectQueryKeys.detail(scope, projectId), 'drawings', drawingId];
  const queryKey = [...drawingKey, 'conversion', revisionId];
  const params = { projectId, drawingId, revisionId: revisionId ?? '' };
  const query = useQuery({
    queryKey,
    enabled: revisionId !== undefined,
    queryFn: async ({ signal }): Promise<DrawingConversionState> => {
      const { data, status } = await client.call(getDrawingConversionRoute, { signal, params });
      if (!('conversion' in data)) {
        throw unexpectedAnswer(getDrawingConversionRoute.operationId, status);
      }
      return data;
    },
  });
  const confirm = useMutation({
    /** The file whose PDF was compared. */
    mutationFn: async (fileId: string): Promise<DrawingConversionState> => {
      const { data, status } = await client.call(confirmDrawingConversionRoute, {
        params,
        body: { fileId },
        // By the file: a second file of one revision is a second confirmation.
        idempotencyKey: keyFor(['confirm-conversion', revisionId, fileId]),
      });
      if (!('conversion' in data)) {
        throw unexpectedAnswer(confirmDrawingConversionRoute.operationId, status);
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
    },
    // Refused as out of date: what is on screen is read again.
    onError: () => void queryClient.invalidateQueries({ queryKey }),
  });
  const state = unlessRefused(query.data, query.error);
  return { conversion: state?.conversion ?? null, refetch: query.refetch, confirm };
}
