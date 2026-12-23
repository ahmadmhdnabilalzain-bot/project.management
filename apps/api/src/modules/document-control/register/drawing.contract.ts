import {
  defineRoute,
  DRAWING_TYPES,
  drawingRevisionSchema,
  drawingSchema,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';

/**
 * The write routes of the register; everything typed by a person passes the money guard. The read
 * routes are in `@pm/contracts`, which the web uses.
 */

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
  /** Shop and as-built drawings: the shop-drawing submittal revision this sheet answers. */
  sourceSubmittalRevisionId: z.uuid().optional(),
});
export type CreateRevisionRequest = z.infer<typeof createRevisionRequestSchema>;

export const projectIdParamSchema = z.uuid();
export const idParamSchema = z.uuid();

export const shareRequestSchema = z.strictObject({
  /** The companies that are to review it. */
  recipientOrgIds: z.array(z.uuid()).min(1).max(20),
});
export const issueRequestSchema = z.strictObject({
  /** The companies that are to have the published revision. */
  recipientOrgIds: z.array(z.uuid()).min(1).max(20),
});
export type IssueRequest = z.infer<typeof issueRequestSchema>;
export const withdrawRequestSchema = z.strictObject({ reason: text(1000) });
export const emptyRequestSchema = z.strictObject({}).optional();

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

export const createRevisionRoute = defineRoute({
  operationId: 'createDrawingRevision',
  method: 'post',
  path: `${BASE}/{drawingId}/revisions`,
  summary: 'Start the next revision in work in progress',
  tags,
  requestBody: createRevisionRequestSchema,
  responses: {
    201: { description: 'The revision.', schema: drawingRevisionSchema },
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
      200: { description: 'The revision after the move.', schema: drawingRevisionSchema },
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

export const issueRevisionRoute = defineRoute({
  operationId: 'issueDrawingRevision',
  method: 'post',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/issue`,
  summary: 'Give the published revision to companies that were not given it',
  tags,
  requestBody: issueRequestSchema,
  responses: {
    200: { description: 'The revision.', schema: drawingRevisionSchema },
    404: hidden,
    422: problem('Not the current published revision, or a company cannot be given it.'),
  },
});
