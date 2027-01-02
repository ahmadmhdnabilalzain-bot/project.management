/**
 * A company's own stamp placed by hand on a published drawing revision (design
 * `digital-signatures-basic.md` section 9.4; RULINGS §32: a stamp never covers anything drawn).
 * Places on a sheet are fractions of the page as the reader sees it, from its top left corner.
 */
import { z } from 'zod';
import { STAMP_PURPOSES } from '../signatures/stamps.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** The printed size of a placed stamp, in points: 45 mm by 36 mm on the sheet. */
const BOX_WIDTH = 128;
const BOX_HEIGHT = 102;
export const DRAWING_STAMP_BOX = { width: BOX_WIDTH, height: BOX_HEIGHT } as const;
/** No drawing file has more sheets than the pins and notes accept. */
const MAX_PAGE = 2000;

const BASE = '/v1/projects/{projectId}/drawings/{drawingId}/revisions/{revisionId}/stamps';
const tags = ['drawings'];
const params = z.object({ projectId: z.uuid(), drawingId: z.uuid(), revisionId: z.uuid() });

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const hidden = problem('No such drawing or revision for this company.');

const fraction = z.number().min(0).max(1);

export const drawingStampSchema = z.strictObject({
  id: z.uuid(),
  companyName: z.string(),
  purpose: z.enum(STAMP_PURPOSES),
  page: z.number().int().positive(),
  x: fraction,
  y: fraction,
  width: fraction,
  height: fraction,
  appliedAt: z.iso.datetime(),
  /** The person, named to their own company only. */
  appliedBy: z.string().nullable(),
});
export type DrawingStamp = z.infer<typeof drawingStampSchema>;

export const drawingStampListSchema = z.strictObject({
  items: z.array(drawingStampSchema),
  /** The stamps of the reader's company that the reader may place on this revision now. */
  mine: z.array(
    z.strictObject({
      stampId: z.uuid(),
      name: z.string(),
      purpose: z.enum(STAMP_PURPOSES),
    }),
  ),
});
export type DrawingStampList = z.infer<typeof drawingStampListSchema>;

export const placeDrawingStampSchema = z.strictObject({
  stampId: z.uuid(),
  page: z.number().int().positive().max(MAX_PAGE),
  x: fraction,
  y: fraction,
});
export type PlaceDrawingStamp = z.infer<typeof placeDrawingStampSchema>;

export const listDrawingStampsRoute = defineRoute({
  operationId: 'listDrawingStamps',
  method: 'get',
  path: BASE,
  summary: 'The stamps placed on a revision, and those the reader may place',
  tags,
  request: { params },
  responses: {
    200: { description: 'The stamps.', schema: drawingStampListSchema },
    404: hidden,
  },
});

export const placeDrawingStampRoute = defineRoute({
  operationId: 'placeDrawingStamp',
  method: 'post',
  path: BASE,
  summary: 'Place a stamp of your company on a published revision. It cannot be taken off again',
  tags,
  request: {
    params,
    headers: z.object({ 'idempotency-key': z.string() }),
    body: placeDrawingStampSchema,
  },
  responses: {
    201: { description: 'The stamp as placed.', schema: drawingStampSchema },
    401: problem('Sign in again first (`STEP_UP_REQUIRED`).'),
    403: problem('You may not apply this stamp here (`FORBIDDEN`).'),
    404: hidden,
    409: problem(
      'This stamp is already on the page (`STAMP_ALREADY_PLACED`), or the print copy is still being prepared (`DRAWING_PRINT_NOT_READY`).',
    ),
    422: problem(
      'Something is drawn there, or another stamp is (`STAMP_PLACE_TAKEN`); the stamp cannot be used (`STAMP_STATE_INVALID`); or the revision takes no stamp.',
    ),
  },
});

export const drawingStampImageRoute = defineRoute({
  operationId: 'getDrawingStampImage',
  method: 'get',
  path: `${BASE}/{stampPlacementId}/image`,
  summary: 'The picture of a placed stamp, as it was when it was placed',
  tags,
  request: { params: params.extend({ stampPlacementId: z.uuid() }) },
  responses: {
    200: {
      description: 'PNG.',
      schema: z.string().meta({ format: 'binary' }),
      contentType: 'image/png',
    },
    404: hidden,
  },
});
