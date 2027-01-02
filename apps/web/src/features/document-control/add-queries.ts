import {
  createDrawingRoute,
  createRevisionRoute,
  getDrawingOptionsRoute,
  publishRevisionRoute,
  shareRevisionRoute,
  type DrawingOptions,
  type DrawingRevision,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const drawingsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'drawings'] as const;

/** What the form offers this person. Asked only where they may register drawings. */
export function useDrawingOptions(scope: ProjectScope, projectId: string, isAllowed: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'drawing-options'],
    enabled: isAllowed,
    queryFn: async ({ signal }): Promise<DrawingOptions> => {
      const { data, status } = await client.call(getDrawingOptionsRoute, {
        signal,
        params: { projectId },
      });
      if (!('recipients' in data)) {
        throw unexpectedAnswer(getDrawingOptionsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Sends a revision to reviewers, or publishes it. The record version read goes with it. */
export function useMoveRevision(scope: ProjectScope, projectId: string, drawingId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      revision,
      recipientOrgIds,
      issueForTender,
    }: {
      readonly revision: DrawingRevision;
      /** Given: share with these companies. Left out: publish. */
      readonly recipientOrgIds?: readonly string[];
      /** Publishing a design drawing: mark it as issued for tender. */
      readonly issueForTender?: boolean;
    }): Promise<DrawingRevision> => {
      const route = recipientOrgIds ? shareRevisionRoute : publishRevisionRoute;
      const body = recipientOrgIds
        ? { recipientOrgIds: [...recipientOrgIds] }
        : issueForTender
          ? { issueForTender }
          : {};
      const { data, status } = await client.call(route, {
        params: { projectId, drawingId, revisionId: revision.id },
        body,
        ifMatch: revision.rowVersion,
        idempotencyKey: keyFor([route.operationId, revision.id, revision.rowVersion, body]),
      });
      if (!('container' in data)) throw unexpectedAnswer(route.operationId, status);
      return data;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: drawingsKey(scope, projectId) }),
  });
}

export { createDrawingRoute, createRevisionRoute, drawingsKey };
