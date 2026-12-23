/**
 * The routes of markup and review comments as this screen calls them (docs/design/markup-and-stamps.md
 * section 2). The annotation format is the one in `@pm/contracts`. The envelopes below are
 * provisional: they stand in until the API's own route contracts are in `@pm/contracts`, and then
 * this file goes.
 */
import {
  defineRoute,
  markupAnnotationSchema,
  markupDocumentSchema,
  MARKUP_UNIT,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';

export const COMMENT_MAX_LENGTH = 2_000;

export const layerSchema = z.object({
  id: z.string(),
  organisationId: z.string(),
  organisationName: z.string(),
  colourToken: z.string().nullable(),
  sealedAt: z.string().nullable(),
  annotations: z.array(markupAnnotationSchema),
});
export type SealedLayer = z.infer<typeof layerSchema>;

export const draftSchema = z.object({
  rowVersion: z.number().int(),
  colourToken: z.string().nullable(),
  annotations: z.array(markupAnnotationSchema),
});
export type MarkupDraft = z.infer<typeof draftSchema>;

export const layersSchema = z.object({
  layers: z.array(layerSchema),
  draft: draftSchema.nullable(),
});
export type LayersResponse = z.infer<typeof layersSchema>;

const coordinate = z.number().int().min(0).max(MARKUP_UNIT);

export const anchorSchema = z.object({
  fileId: z.string(),
  page: z.number().int().min(1),
  x: coordinate,
  y: coordinate,
});
export type CommentAnchor = z.infer<typeof anchorSchema>;

export const commentSchema = z.object({
  id: z.string(),
  organisationId: z.string(),
  organisationName: z.string(),
  body: z.string(),
  anchor: anchorSchema.nullable(),
  sealed: z.boolean(),
  rowVersion: z.number().int(),
  createdAt: z.string(),
});
export type ReviewComment = z.infer<typeof commentSchema>;

export const commentListSchema = z.object({ data: z.array(commentSchema) });

export interface NewComment {
  readonly body: string;
  readonly lang: 'en' | 'ar';
  readonly anchor: CommentAnchor;
}

const problem = {
  description: 'Problem',
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
};
const REVISION =
  '/v1/projects/{projectId}/submittals/{submittalId}/revisions/{revisionNo}' as const;
const tags = ['markup'];
const failures = {
  403: problem,
  404: problem,
  409: problem,
  412: problem,
  422: problem,
  428: problem,
};

export const getLayersRoute = defineRoute({
  operationId: 'getMarkupLayers',
  method: 'get',
  path: `${REVISION}/files/{fileId}/layers`,
  summary: 'Sealed layers, and the draft of the caller’s company.',
  tags,
  responses: { 200: { description: 'Layers', schema: layersSchema }, ...failures },
});

export const putDraftRoute = defineRoute({
  operationId: 'putMarkupDraft',
  method: 'put',
  path: `${REVISION}/files/{fileId}/layers/me`,
  summary: 'Replace the caller’s draft. Needs `If-Match`; 0 when there is none yet.',
  tags,
  request: { body: markupDocumentSchema },
  responses: { 200: { description: 'The draft', schema: draftSchema }, ...failures },
});

export const listCommentsRoute = defineRoute({
  operationId: 'listReviewComments',
  method: 'get',
  path: `${REVISION}/comments`,
  summary: 'Sealed comments, and the drafts of the caller’s company.',
  tags,
  responses: { 200: { description: 'Comments', schema: commentListSchema }, ...failures },
});

export const createCommentRoute = defineRoute({
  operationId: 'createReviewComment',
  method: 'post',
  path: `${REVISION}/comments`,
  summary: 'Write a draft comment. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: { description: 'The comment', schema: commentSchema }, ...failures },
});

export const updateCommentRoute = defineRoute({
  operationId: 'updateReviewComment',
  method: 'patch',
  path: `${REVISION}/comments/{commentId}`,
  summary: 'Change a draft comment. Needs `If-Match`.',
  tags,
  responses: { 200: { description: 'The comment', schema: commentSchema }, ...failures },
});

export const deleteCommentRoute = defineRoute({
  operationId: 'deleteReviewComment',
  method: 'delete',
  path: `${REVISION}/comments/{commentId}`,
  summary: 'Delete a draft comment. Needs `If-Match`.',
  tags,
  responses: { 200: { description: 'Gone', schema: z.object({}) }, ...failures },
});
