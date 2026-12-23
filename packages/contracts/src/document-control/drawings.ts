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

/** The envelope of every list (docs/api/conventions.md section 2.1). */
export const drawingPageSchema = z.object({
  data: z.array(drawingSchema),
  page: z.object({ limit: z.int().min(1), nextCursor: z.string().nullable() }),
});
export type DrawingPage = z.infer<typeof drawingPageSchema>;

/** "Any of" (section 3): `a,b`. */
const anyOf = <T extends z.ZodType<unknown, string>>(value: T) =>
  z
    .string()
    .transform((joined) => joined.split(','))
    .pipe(z.array(value).min(1).max(50));

/**
 * A signed cursor holds the sort key values, and a drawing number may be 200 characters of up to
 * four bytes, in base64url beside the other fields and the signature (API conventions 2.2).
 */
export const MAX_CURSOR_LENGTH = 2_000;

/** An unknown parameter is refused, never ignored. */
export const listDrawingsQuerySchema = z.strictObject({
  'filter[disciplineCode]': anyOf(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/)).optional(),
  'filter[drawingType]': anyOf(z.enum(DRAWING_TYPES)).optional(),
  /** The state of the drawing's revisions. */
  'filter[container]': anyOf(z.enum(DRAWING_CONTAINERS)).optional(),
  /** Words of the number or a title. */
  q: z.string().trim().min(2).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH).optional(),
});
export type ListDrawingsQuery = z.infer<typeof listDrawingsQuerySchema>;

/** The drawing with the revisions the caller's company may see, newest first. */
export const drawingDetailSchema = drawingSchema.extend({
  /** A published revision exists that your company has not been given; nothing else is said of it. */
  publishedRevisionWithheld: z.boolean(),
  revisions: z.array(drawingRevisionSchema),
});
export type DrawingDetail = z.infer<typeof drawingDetailSchema>;

/**
 * `inline`, the default, opens the file on screen and needs `drawing:view`; `attachment` saves it
 * and needs `drawing:download` within the drawing's discipline and area. A browser that shows a
 * file has it: the right to download is a rule of work, not a lock.
 */
export const drawingFileQuerySchema = z.strictObject({
  disposition: z.enum(['inline', 'attachment']).default('inline'),
});
export type DrawingFileQuery = z.infer<typeof drawingFileQuerySchema>;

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
  responses: {
    200: { description: 'A page of drawings.', schema: drawingPageSchema },
    400: {
      description:
        'A query parameter is not valid (`VALIDATION_FAILED`). A cursor that is expired, altered ' +
        'or from another list is the field error `cursor`, code `CURSOR_INVALID`.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
    404: hidden,
  },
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
 * The query is {@link drawingFileQuerySchema}. For a superseded revision this never returns the
 * original file: only its watermarked copy, and until that copy can be made, a refusal (404). The
 * viewer shows whatever this returns, and an unmarked superseded sheet looks like a valid one.
 *
 * The signed link carries the disposition, and an inline one lives a minute at most: a viewer asks
 * again when it has expired. The viewer reads the link with `fetch`, so the storage must answer
 * ranges and expose `Content-Range` and `ETag`.
 */
export const getDrawingRevisionFileRoute = defineRoute({
  operationId: 'getDrawingRevisionFile',
  method: 'get',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/file`,
  summary: 'A short-lived link to the file of a revision',
  tags,
  responses: {
    200: { description: 'The link.', schema: drawingFileSchema },
    403: {
      description: 'You may open this file on screen, not save it (`FORBIDDEN`).',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
    404: hidden,
  },
});

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

/**
 * A controlled print copy (design 02 R-20): the drawing with its number, revision, the time, the
 * person, a QR code and "uncontrolled when printed". Made for one person at one moment, recorded
 * in the audit log, and stored nowhere. Needs `drawing:download`.
 */
export const printDrawingRevisionRoute = defineRoute({
  operationId: 'printDrawingRevision',
  method: 'get',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/print`,
  summary: 'A controlled print copy of a published or archived revision, as a PDF',
  tags,
  responses: {
    200: {
      description:
        'The PDF. `x-pm-print-sheet-mm` is the first sheet, `x-pm-print-strip-pages` counts the pages that grew by a strip.',
      schema: z.string().meta({ format: 'binary' }),
      contentType: 'application/pdf',
    },
    403: problem('You may open this drawing, not take a copy of it (`FORBIDDEN`).'),
    404: hidden,
    409: problem('The copy is still being prepared (`DRAWING_PRINT_NOT_READY`).'),
    422: problem('Not issued, or no print copy can be made of the file.'),
    503: problem('Too many copies at once (`DRAWING_PRINT_BUSY`).'),
  },
});

/**
 * The PDF made from a drawing that was uploaded as DXF (docs/design/cad-and-print.md). Everyone who
 * may see the revision sees that its PDF is a converted one, and what could not be drawn.
 */
export const drawingConversionSchema = z.object({
  /** `null`: the file of this revision was not converted. */
  conversion: z
    .object({
      status: z.enum(['preparing', 'ready', 'failed']),
      /** The uploaded drawing file this is about: a confirmation names it. */
      fileId: z.uuid(),
      failureCode: z.string().nullable(),
      /** What is missing from the PDF or differs from the drawing, by name. */
      problems: z.array(z.object({ kind: z.string(), name: z.string(), count: z.number() })),
      /** The drawing had no paper layout, so its PDF has no scale. */
      fitted: z.boolean(),
      /** When the company that uploaded it compared the PDF with the drawing. */
      confirmedAt: z.iso.datetime().nullable(),
      mayConfirm: z.boolean(),
    })
    .nullable(),
});
export type DrawingConversionState = z.infer<typeof drawingConversionSchema>;

export const getDrawingConversionRoute = defineRoute({
  operationId: 'getDrawingConversion',
  method: 'get',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/conversion`,
  summary: 'Whether the PDF of a revision was converted from a drawing file, and how that went',
  tags,
  responses: {
    200: { description: 'The conversion, or `null`.', schema: drawingConversionSchema },
    404: hidden,
  },
});

export const confirmDrawingConversionSchema = z
  .object({
    /** `fileId` of the conversion that was compared: a file uploaded since is not confirmed. */
    fileId: z.uuid(),
  })
  .strict();

export const confirmDrawingConversionRoute = defineRoute({
  operationId: 'confirmDrawingConversion',
  method: 'post',
  path: `${BASE}/{drawingId}/revisions/{revisionId}/conversion/confirm`,
  summary: 'The company that uploaded the drawing says it compared the converted PDF with it',
  tags,
  requestBody: confirmDrawingConversionSchema,
  responses: {
    200: { description: 'The conversion, confirmed.', schema: drawingConversionSchema },
    403: problem('Only the company that uploaded the drawing confirms it (`FORBIDDEN`).'),
    404: hidden,
    409: problem('The file of the revision is no longer the one compared (`STALE_VERSION`).'),
    422: problem('There is no PDF to confirm, or the revision is no longer work in progress.'),
  },
});
