import { z } from 'zod';
import { moneyFreeText } from '../money-guard/index.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * The drawing register (design 02 §2.3): what a client reads, and the requests that change it.
 * Everything typed by a person passes the money guard.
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
  /** For construction, with no contract revision (C) published yet: nothing of it is to be built. */
  contractRevisionPending: z.boolean(),
  /** The number printed on the sheet of the newest revision given to you that says one. */
  sheetNumber: z.string().nullable(),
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
  /** As printed on the sheet, for information: not our number or revision code. */
  sheetNumber: z.string().nullable(),
  sheetRevision: z.string().nullable(),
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
  /**
   * For the company that originates the drawing: the companies with a login that were not given the
   * current revision, for example because they joined later. Empty for every other company.
   */
  currentRevisionMissing: z.array(z.object({ organisationId: z.uuid(), name: z.string() })),
  revisions: z.array(drawingRevisionSchema),
  /**
   * When a design drawing was issued for construction, and by whom: the person is named only to
   * their own company. `null` for a drawing that never was, or was registered as IFC.
   */
  constructionIssue: z.object({ at: z.iso.datetime(), byName: z.string().nullable() }).nullable(),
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
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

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

export const drawingDisciplineCodeSchema = moneyFreeText(z.string().max(32).regex(CODE));

export const createDrawingRequestSchema = z
  .strictObject({
    titleEn: text(300).optional(),
    titleAr: text(300).optional(),
    /** The same code the discipline conditions of a role use (A3). */
    disciplineCode: drawingDisciplineCodeSchema,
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
  /** The number and revision printed on the sheet, confirmed by the person. Information only. */
  sheetNumber: moneyFreeText(z.string().trim().min(1).max(60)).optional(),
  sheetRevision: moneyFreeText(z.string().trim().min(1).max(20)).optional(),
  /** Shop and as-built drawings: the shop-drawing submittal revision this sheet answers. */
  sourceSubmittalRevisionId: z.uuid().optional(),
});
export type CreateRevisionRequest = z.infer<typeof createRevisionRequestSchema>;

export const shareRequestSchema = z.strictObject({
  /** The companies that are to review it. */
  recipientOrgIds: z.array(z.uuid()).min(1).max(20),
});
/** Companies one request gives a published revision to at most. */
export const MAX_ISSUE_RECIPIENTS = 20;
export const issueRequestSchema = z.strictObject({
  /** The companies that are to have the published revision. */
  recipientOrgIds: z.array(z.uuid()).min(1).max(MAX_ISSUE_RECIPIENTS),
});
export type IssueRequest = z.infer<typeof issueRequestSchema>;
export const withdrawRequestSchema = z.strictObject({ reason: text(1000) });
export const emptyRequestSchema = z.strictObject({}).optional();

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

export const issueForConstructionRoute = defineRoute({
  operationId: 'issueDrawingForConstruction',
  method: 'post',
  path: `${BASE}/{drawingId}/issue-for-construction`,
  summary: 'Turn a design drawing into a contract drawing: its next revision is C01',
  tags,
  requestBody: z.strictObject({}).optional(),
  responses: {
    200: { description: 'The drawing, now IFC.', schema: drawingSchema },
    403: problem('Only the consultant that originates a design drawing issues it.'),
    404: hidden,
    409: problem('The drawing changed since you read it.'),
    422: problem('Not a design drawing, issued already, or a revision is in progress.'),
    428: problem('Send If-Match with the rowVersion of the drawing.'),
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

/** A place in the building, for the floor or area of a new drawing. */
export const drawingLocationSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  /** `/` and the codes from the root. */
  path: z.string(),
});
export type DrawingLocation = z.infer<typeof drawingLocationSchema>;

export const drawingOptionsSchema = z.object({
  /** The types the caller's company may register: design types are a consultant's. */
  drawingTypes: z.array(z.enum(DRAWING_TYPES)),
  locations: z.array(drawingLocationSchema),
  /** The companies a revision can be sent to: those with a login on the project, not your own. */
  recipients: z.array(z.object({ organisationId: z.uuid(), name: z.string() })),
  /** A DXF drawing may be uploaded, and is converted to PDF. */
  acceptsDxf: z.boolean(),
});
export type DrawingOptions = z.infer<typeof drawingOptionsSchema>;

export const getDrawingOptionsRoute = defineRoute({
  operationId: 'getDrawingOptions',
  method: 'get',
  path: '/v1/projects/{projectId}/drawing-options',
  summary: 'What the form that adds or sends a drawing offers to the caller',
  tags,
  responses: {
    200: { description: 'The choices.', schema: drawingOptionsSchema },
    403: problem('You may not register drawings.'),
  },
});
