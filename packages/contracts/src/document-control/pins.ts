import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type ResponseContract } from '../route-contract.js';

/**
 * Pins on drawings (U-05, design `drawing-pins.md`): a record at a point of a sheet. A pin is told
 * only to somebody who holds the revision and may read the record.
 */
export const PIN_STATUSES = ['placed', 'carried', 'needs_review'] as const;
export type PinStatus = (typeof PIN_STATUSES)[number];

/** A record type that can be pinned is a key its module registers. */
const recordType = z.string().regex(/^[a-z][a-z0-9_]{1,62}$/);
const fraction = z.number().min(0).max(1);
const place = {
  revisionId: z.uuid(),
  page: z.number().int().min(1).max(2000),
  /** Fractions of the page as displayed, origin top left. */
  x: fraction,
  y: fraction,
};

export const createPinSchema = z.strictObject({ ...place, recordType, recordId: z.uuid() });
export type CreatePin = z.infer<typeof createPinSchema>;

export const placePinSchema = z.strictObject(place);
export type PlacePin = z.infer<typeof placePinSchema>;

export const pinSchema = z.object({
  id: z.uuid(),
  drawingId: z.uuid(),
  revisionId: z.uuid(),
  page: z.number().int(),
  x: z.number(),
  y: z.number(),
  status: z.enum(PIN_STATUSES),
  record: z.object({
    type: z.string(),
    id: z.uuid(),
    reference: z.string(),
    titleEn: z.string().nullable(),
    titleAr: z.string().nullable(),
    closed: z.boolean(),
  }),
  /** The caller may move, confirm or remove it. */
  mayChange: z.boolean(),
  rowVersion: z.number().int().min(1),
});
export type Pin = z.infer<typeof pinSchema>;

export const pinPageSchema = z.object({
  data: z.array(pinSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type PinPage = z.infer<typeof pinPageSchema>;

export const sheetPinPageSchema = pinPageSchema.extend({
  /** The caller's role lets it pin a record on this drawing. */
  mayAdd: z.boolean(),
});
export type SheetPinPage = z.infer<typeof sheetPinPageSchema>;

export const removedPinSchema = z.object({ pinId: z.uuid() });

const paging = {
  cursor: z.string().max(LIST_CURSOR_MAX, 'CURSOR_INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
};

export const listSheetPinsQuerySchema = z.strictObject({
  ...paging,
  /** Also the pins of records that are closed. */
  includeClosed: z.enum(['true', 'false']).default('false'),
});
export type ListSheetPinsQuery = z.infer<typeof listSheetPinsQuerySchema>;

export const listRecordPinsQuerySchema = z.strictObject({
  ...paging,
  recordType,
  recordId: z.uuid(),
});
export type ListRecordPinsQuery = z.infer<typeof listRecordPinsQuerySchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const problems = {
  400: problem('Bad body, query, `Idempotency-Key` or `If-Match`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The drawing, revision or pin does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused it; see `code`.'),
};

const BASE = '/v1/projects/{projectId}';
const tags = ['document-control'];
const stored = { description: 'The pin.', schema: pinSchema };
const listed = { description: 'A page of pins.', schema: pinPageSchema };
const sheetListed = { description: 'A page of pins.', schema: sheetPinPageSchema };

export const listSheetPinsRoute = defineRoute({
  operationId: 'listSheetPins',
  method: 'get',
  path: `${BASE}/drawings/{drawingId}/revisions/{revisionId}/pins`,
  summary: 'The pins of one revision that the caller may see',
  tags,
  responses: { 200: sheetListed, ...problems },
});

export const listRecordPinsRoute = defineRoute({
  operationId: 'listRecordPins',
  method: 'get',
  path: `${BASE}/pins`,
  summary: 'Where one record is pinned, on the revisions the caller holds',
  tags,
  responses: { 200: listed, ...problems },
});

export const createPinRoute = defineRoute({
  operationId: 'createPin',
  method: 'post',
  path: `${BASE}/drawings/{drawingId}/pins`,
  summary: 'Pin a record on the current published revision',
  tags,
  responses: { 201: stored, ...problems },
});

export const placePinRoute = defineRoute({
  operationId: 'placePin',
  method: 'put',
  path: `${BASE}/drawings/{drawingId}/pins/{pinId}/placement`,
  summary: 'Move a pin, or confirm its place on a new revision',
  tags,
  responses: { 200: stored, ...problems },
});

export const removePinRoute = defineRoute({
  operationId: 'removePin',
  method: 'delete',
  path: `${BASE}/drawings/{drawingId}/pins/{pinId}`,
  summary: 'Remove a pin',
  tags,
  responses: { 200: { description: 'Removed.', schema: removedPinSchema }, ...problems },
});
