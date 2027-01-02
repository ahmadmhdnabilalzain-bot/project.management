/** The element links of a revision's model, as far as the person may see them. */
import {
  createModelLinkRoute,
  listModelLinksRoute,
  modelLinkPageSchema,
  removeModelLinkRoute,
  type ModelLink,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { everyPage } from '../pins/pin-queries';
import type { RevisionOfDrawing } from './use-model';

/** The most the route gives at once. */
const PAGE = 200;

export type LinkChange =
  | { readonly kind: 'create'; readonly elementId: string; readonly recordId: string }
  | { readonly kind: 'remove'; readonly link: ModelLink };

export function useElementLinks({ projectId, drawingId, revisionId }: RevisionOfDrawing) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  const scope = useSignedInUser();
  const can = useCan();
  const maySee = can('drawing_pin:view');
  const linksKey = [
    ...projectQueryKeys.detail(scope, projectId),
    'drawings',
    drawingId,
    'model-links',
  ] as const;

  const query = useQuery({
    queryKey: [...linksKey, revisionId],
    enabled: maySee,
    queryFn: async ({ signal }) => {
      let mayAdd = false;
      const { items, isCut } = await everyPage<ModelLink>(async (at) => {
        const { data, status } = await client.call(listModelLinksRoute, {
          signal,
          params: { projectId, drawingId, revisionId },
          query: { limit: String(PAGE), ...at },
        });
        if (status !== 200) throw unexpectedAnswer(listModelLinksRoute.operationId, status);
        const answer = modelLinkPageSchema.parse(data);
        mayAdd = answer.mayAdd;
        return { items: answer.data, next: answer.page.nextCursor };
      });
      return { links: items, isCut, mayAdd };
    },
  });
  const data = unlessRefused(query.data, query.error);

  /** Whatever the answer, the links are read again. */
  const change = useMutation({
    mutationFn: async (next: LinkChange): Promise<void> => {
      if (next.kind === 'remove') {
        await client.call(removeModelLinkRoute, {
          params: { projectId, drawingId, linkId: next.link.id },
          ifMatch: next.link.rowVersion,
        });
        return;
      }
      const body = { elementId: next.elementId, recordType: 'blocker', recordId: next.recordId };
      await client.call(createModelLinkRoute, {
        params: { projectId, drawingId, revisionId },
        body,
        idempotencyKey: keyFor([revisionId, body]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: linksKey }),
  });

  return {
    projectId,
    scope,
    maySee,
    query,
    change,
    links: data?.links ?? [],
    isRead: data !== undefined,
    isCut: data?.isCut ?? false,
    mayAdd: (data?.mayAdd ?? false) && can('drawing_pin:create') && can('blocker:view'),
    mayChange: (link: ModelLink) => link.mayChange && can('drawing_pin:edit'),
  };
}

export type ElementLinksView = ReturnType<typeof useElementLinks>;
