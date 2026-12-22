import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * The drawing register as a client reads it (design 02 §2.3). The write routes stay with the API
 * module until a screen calls them.
 */
export const DRAWING_TYPES = [
  'concept',
  'schematic',
  'detailed_design',
  'ifc',
  'shop_drawing',
  'as_built',
] as const;
export type DrawingType = (typeof DRAWING_TYPES)[number];

export const DRAWING_CONTAINERS = ['wip', 'shared', 'published', 'archived'] as const;
export type DrawingContainer = (typeof DRAWING_CONTAINERS)[number];

export const drawingSchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  disciplineCode: z.string(),
  drawingType: z.string(),
  phase: z.string().nullable(),
  locationNodeId: z.uuid().nullable(),
  originatorOrgId: z.uuid(),
  originatorName: z.string(),
  status: z.string(),
  currentRevision: z
    .object({
      id: z.uuid(),
      code: z.string(),
      statusCode: z.string().nullable(),
      publishedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  rowVersion: z.number().int(),
  updatedAt: z.iso.datetime(),
  actions: z.array(z.string()),
});
export type Drawing = z.infer<typeof drawingSchema>;

export const drawingRevisionSchema = z.object({
  id: z.uuid(),
  drawingId: z.uuid(),
  seq: z.number().int(),
  code: z.string(),
  container: z.enum(DRAWING_CONTAINERS),
  statusCode: z.string().nullable(),
  reasonForIssue: z.string(),
  issuedAt: z.iso.datetime().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  archiveReason: z.string().nullable(),
  supersededByRevisionId: z.uuid().nullable(),
  rowVersion: z.number().int(),
  actions: z.array(z.string()),
});
export type DrawingRevision = z.infer<typeof drawingRevisionSchema>;

export const drawingPageSchema = z.object({
  items: z.array(drawingSchema),
  nextCursor: z.string().nullable(),
});
export type DrawingPage = z.infer<typeof drawingPageSchema>;

/** The drawing with the revisions the caller's company may see, newest first. */
export const drawingDetailSchema = drawingSchema.extend({
  revisions: z.array(drawingRevisionSchema),
});
export type DrawingDetail = z.infer<typeof drawingDetailSchema>;

/** A short-lived link to the file of one revision. */
export const drawingFileSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  expiresAt: z.iso.datetime(),
  filename: z.string(),
  contentType: z.string(),
});
export type DrawingFile = z.infer<typeof drawingFileSchema>;

const BASE = '/v1/projects/{projectId}/drawings';
const tags = ['drawings'];
const hidden = {
  description: 'Not found, or not visible to your company.',
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
};

/**
 * The order is part of the contract: most recently updated first, then by number, and the cursor
 * continues that order. The register marks the column, so a server that orders otherwise would
 * make the screen state something false.
 */
export const listDrawingsRoute = defineRoute({
  operationId: 'listDrawings',
  method: 'get',
  path: BASE,
  summary: 'The drawing register, most recently updated first',
  tags,
  responses: { 200: { description: 'A page of drawings.', schema: drawingPageSchema } },
});

export const getDrawingRoute = defineRoute({
  operationId: 'getDrawing',
  method: 'get',
  path: `${BASE}/{drawingId}`,
  summary: 'One drawing with the revisions your company may see, newest first',
  tags,
  responses: { 200: { description: 'The drawing.', schema: drawingDetailSchema }, 404: hidden },
});

/**
 * Not served yet: planned with the attach step of the register (M02-2a).
 *
 * For a superseded revision this must never return the original file: only its watermarked copy,
 * and until that copy can be made, a refusal (404). The viewer shows whatever this returns, and an
 * unmarked superseded sheet looks like a valid one.
 */
export const getDrawingRevisionFileRoute = defineRoute({
  operationId: 'getDrawingRevisionFile',
  method: 'get',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/file`,
  summary: 'A short-lived link to the file of a revision',
  tags,
  responses: { 200: { description: 'The link.', schema: drawingFileSchema }, 404: hidden },
});
