import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import { CONTAINERS } from './drawing-rules.js';
import { DRAWING_TYPES } from './drawings.schema.js';

/** The drawing register on the wire. Everything typed by a person passes the money guard. */

const CODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;

const text = (max: number) =>
  moneyFreeText(
    z
      .string()
      .trim()
      .min(1)
      .max(max)
      .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed.'),
  );

export const createDrawingRequestSchema = z
  .strictObject({
    titleEn: text(300).optional(),
    titleAr: text(300).optional(),
    /** The same code the discipline conditions of a role use (A3). */
    disciplineCode: moneyFreeText(z.string().max(32).regex(CODE)),
    drawingType: z.enum(DRAWING_TYPES),
    phase: text(100).optional(),
    locationNodeId: z.uuid().optional(),
  })
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'Give a title in English or Arabic.',
    path: ['titleEn'],
  });
export type CreateDrawingRequest = z.infer<typeof createDrawingRequestSchema>;

export const createRevisionRequestSchema = z.strictObject({
  reasonForIssue: text(1000),
  /** The suitability code, for example `IFC`. */
  statusCode: moneyFreeText(z.string().max(32).regex(CODE)).optional(),
});
export type CreateRevisionRequest = z.infer<typeof createRevisionRequestSchema>;

export const projectIdParamSchema = z.uuid();
export const idParamSchema = z.uuid();

export const listDrawingsQuerySchema = z.strictObject({
  disciplineCode: z.string().regex(CODE).optional(),
  drawingType: z.enum(DRAWING_TYPES).optional(),
  container: z.enum(CONTAINERS).optional(),
  locationNodeId: z.uuid().optional(),
  /** Words of the number or a title. */
  q: z.string().trim().min(1).max(200).optional(),
  cursor: z
    .string()
    .max(400)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListDrawingsQuery = z.infer<typeof listDrawingsQuerySchema>;

export const shareRequestSchema = z.strictObject({
  /** The companies that are to review it. */
  recipientOrgIds: z.array(z.uuid()).min(1).max(20),
});
export const withdrawRequestSchema = z.strictObject({ reason: text(1000) });
export const emptyRequestSchema = z.strictObject({}).optional();

const drawingSchema = z.object({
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
  /** What the state allows the caller's company to do; permissions still apply. */
  actions: z.array(z.string()),
});

const revisionSchema = z.object({
  id: z.uuid(),
  drawingId: z.uuid(),
  seq: z.number().int(),
  code: z.string(),
  container: z.enum(CONTAINERS),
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

const listSchema = z.object({ items: z.array(drawingSchema), nextCursor: z.string().nullable() });
const detailSchema = drawingSchema.extend({ revisions: z.array(revisionSchema) });

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const BASE = '/v1/projects/{projectId}/drawings';
const tags = ['drawings'];
const hidden = problem('Not found, or not visible to your company.');

export const createDrawingRoute = defineRoute({
  operationId: 'createDrawing',
  method: 'post',
  path: BASE,
  summary: 'Add a drawing to the register; its number is given by the system',
  tags,
  requestBody: createDrawingRequestSchema,
  responses: {
    201: { description: 'The drawing.', schema: drawingSchema },
    422: problem('The number pattern needs a code that was not supplied.'),
  },
});

export const listDrawingsRoute = defineRoute({
  operationId: 'listDrawings',
  method: 'get',
  path: BASE,
  summary: 'The drawing register, by number',
  tags,
  responses: { 200: { description: 'A page of drawings.', schema: listSchema } },
});

export const getDrawingRoute = defineRoute({
  operationId: 'getDrawing',
  method: 'get',
  path: `${BASE}/{drawingId}`,
  summary: 'One drawing with the revisions your company may see, newest first',
  tags,
  responses: { 200: { description: 'The drawing.', schema: detailSchema }, 404: hidden },
});

export const createRevisionRoute = defineRoute({
  operationId: 'createDrawingRevision',
  method: 'post',
  path: `${BASE}/{drawingId}/revisions`,
  summary: 'Start the next revision in work in progress',
  tags,
  requestBody: createRevisionRequestSchema,
  responses: {
    201: { description: 'The revision.', schema: revisionSchema },
    404: hidden,
    422: problem('A revision is already in progress.'),
  },
});

const moveRoute = (action: string, operationId: string, summary: string, body?: z.ZodType) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${BASE}/{drawingId}/revisions/{revisionId}/${action}`,
    summary,
    tags,
    ...(body === undefined ? {} : { requestBody: body }),
    responses: {
      200: { description: 'The revision after the move.', schema: revisionSchema },
      404: hidden,
      409: problem('The revision changed since you read it.'),
      422: problem('The revision cannot be moved that way.'),
      428: problem('Send If-Match with the rowVersion of the revision.'),
    },
  });

export const shareRevisionRoute = moveRoute(
  'share',
  'shareDrawingRevision',
  'Send a revision to the companies that are to review it',
  shareRequestSchema,
);
export const withdrawToWipRoute = moveRoute(
  'withdraw-to-wip',
  'withdrawDrawingRevisionToWip',
  'Take a shared revision back into work in progress',
);
export const publishRevisionRoute = moveRoute(
  'publish',
  'publishDrawingRevision',
  'Publish a revision to the project; the previous one is archived',
);
export const withdrawRevisionRoute = moveRoute(
  'withdraw',
  'withdrawDrawingRevision',
  'Withdraw a published revision',
  withdrawRequestSchema,
);
