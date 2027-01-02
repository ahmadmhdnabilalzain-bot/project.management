import {
  createDrawingRoute,
  createRevisionRoute,
  getDrawingOptionsRoute,
  issueForConstructionRoute,
  issueRevisionRoute,
  publishRevisionRoute,
  shareRevisionRoute,
  type DrawingDetail,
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
    }: {
      readonly revision: DrawingRevision;
      /** Given: share with these companies. Left out: publish. */
      readonly recipientOrgIds?: readonly string[];
    }): Promise<DrawingRevision> => {
      const route = recipientOrgIds ? shareRevisionRoute : publishRevisionRoute;
      const body = recipientOrgIds ? { recipientOrgIds: [...recipientOrgIds] } : {};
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

/** Turns a design drawing into a contract drawing, on the version of the drawing read. */
export function useIssueForConstruction(
  scope: ProjectScope,
  projectId: string,
  drawing: Pick<DrawingDetail, 'id' | 'rowVersion'>,
) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (): Promise<void> => {
      const { data, status } = await client.call(issueForConstructionRoute, {
        params: { projectId, drawingId: drawing.id },
        body: {},
        ifMatch: drawing.rowVersion,
        idempotencyKey: keyFor([
          issueForConstructionRoute.operationId,
          drawing.id,
          drawing.rowVersion,
        ]),
      });
      if (!('drawingType' in data)) {
        throw unexpectedAnswer(issueForConstructionRoute.operationId, status);
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: drawingsKey(scope, projectId) }),
  });
}

/** Gives the current revision to companies that were not given it. */
export function useIssueRevision(
  scope: ProjectScope,
  projectId: string,
  drawingId: string,
  revisionId: string,
  /** Runs also when the caller is gone by then, as it is once nobody is left to be given it. */
  onGiven: () => void,
) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (recipientOrgIds: readonly string[]): Promise<DrawingRevision> => {
      const body = { recipientOrgIds: [...recipientOrgIds] };
      const { data, status } = await client.call(issueRevisionRoute, {
        params: { projectId, drawingId, revisionId },
        body,
        idempotencyKey: keyFor([issueRevisionRoute.operationId, revisionId, body]),
      });
      if (!('container' in data)) {
        throw unexpectedAnswer(issueRevisionRoute.operationId, status);
      }
      return data;
    },
    onSuccess: onGiven,
    onSettled: () => queries.invalidateQueries({ queryKey: drawingsKey(scope, projectId) }),
  });
}

export { createDrawingRoute, createRevisionRoute, drawingsKey };
