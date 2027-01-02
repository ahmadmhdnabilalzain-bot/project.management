import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type ResponseContract } from '../route-contract.js';

/**
 * Links from an element of a 3D model to a record (design `model-viewer.md`, V3). A link is told
 * only to somebody who holds a revision with the element and may read the record.
 */

/** An IFC `GlobalId`: 22 characters of its own base-64 alphabet. Nothing else is stored. */
export const ifcElementIdSchema = z.string().regex(/^[0-9A-Za-z_$]{22}$/);

export const createModelLinkSchema = z.strictObject({
  elementId: ifcElementIdSchema,
  /** A record type its module registers as one that can be pinned. */
  recordType: z.string().regex(/^[a-z][a-z0-9_]{1,62}$/),
  recordId: z.uuid(),
});
export type CreateModelLink = z.infer<typeof createModelLinkSchema>;

export const modelLinkSchema = z.object({
  id: z.uuid(),
  elementId: ifcElementIdSchema,
  /** The revision the link was made on; it is shown on that one and the later ones. */
  revisionId: z.uuid(),
  record: z.object({
    type: z.string(),
    id: z.uuid(),
    reference: z.string(),
    titleEn: z.string().nullable(),
    titleAr: z.string().nullable(),
    closed: z.boolean(),
  }),
  /** The caller may remove it. */
  mayChange: z.boolean(),
  rowVersion: z.number().int().min(1),
});
export type ModelLink = z.infer<typeof modelLinkSchema>;

export const modelLinkPageSchema = z.object({
  data: z.array(modelLinkSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
  /** The caller's role lets it link an element of this model. */
  mayAdd: z.boolean(),
});
export type ModelLinkPage = z.infer<typeof modelLinkPageSchema>;

export const removedModelLinkSchema = z.object({ linkId: z.uuid() });

export const listModelLinksQuerySchema = z.strictObject({
  cursor: z.string().max(LIST_CURSOR_MAX, 'CURSOR_INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  /** Only the links of one element. */
  elementId: ifcElementIdSchema.optional(),
});
export type ListModelLinksQuery = z.infer<typeof listModelLinksQuerySchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const problems = {
  400: problem('Bad body, query, `Idempotency-Key` or `If-Match`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The drawing, revision, model or link does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused it; see `code`.'),
};

const DRAWING = '/v1/projects/{projectId}/drawings/{drawingId}';
const OF_REVISION = `${DRAWING}/revisions/{revisionId}/model/links`;
const tags = ['document-control'];

export const listModelLinksRoute = defineRoute({
  operationId: 'listModelLinks',
  method: 'get',
  path: OF_REVISION,
  summary: 'The element links of a model that the caller may see',
  tags,
  responses: { 200: { description: 'A page of links.', schema: modelLinkPageSchema }, ...problems },
});

export const createModelLinkRoute = defineRoute({
  operationId: 'createModelLink',
  method: 'post',
  path: OF_REVISION,
  summary: 'Link an element of a model to a record',
  tags,
  responses: { 201: { description: 'The link.', schema: modelLinkSchema }, ...problems },
});

export const removeModelLinkRoute = defineRoute({
  operationId: 'removeModelLink',
  method: 'delete',
  path: `${DRAWING}/model/links/{linkId}`,
  summary: 'Remove an element link',
  tags,
  responses: { 200: { description: 'Removed.', schema: removedModelLinkSchema }, ...problems },
});
