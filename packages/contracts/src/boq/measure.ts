/**
 * Measuring on a drawing (`docs/design/bill-of-quantities.md` section 6). Everything here belongs
 * to the measuring company alone. A request carries points, never a result: the server computes it.
 * Points are page points of the sheet as displayed, from its top left corner.
 */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { BOQ_ITEM_PATH, BOQ_BILL_PATH, boqProblems, boqTags } from './route-parts.js';

export const BOQ_MEASURE_KINDS = ['length', 'area', 'count'] as const;
export type BoqMeasureKind = (typeof BOQ_MEASURE_KINDS)[number];
export const BOQ_MEASURE_UNITS = ['m', 'm2', 'm3', 'nr'] as const;
export const BOQ_SCALE_METHODS = ['points', 'ratio'] as const;

export const BOQ_MEASURE_POINTS_MAX = 500;
export const BOQ_MEASUREMENTS_MAX = 500;
export const BOQ_MEASURE_LABEL_MAX = 200;

/** Far past any sheet; a coordinate is stored with two decimals. */
const coordinate = z.number().min(0).max(100_000);
const point = z.strictObject({ x: coordinate, y: coordinate });
const page = z.int().min(1).max(2000);
const points = z.array(point).min(1).max(BOQ_MEASURE_POINTS_MAX);
const multiplier = z.number().positive().max(1_000_000).multipleOf(0.0001).nullable();
// eslint-disable-next-line no-control-regex -- the rule is what this pattern is for.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const label = z
  .string()
  .trim()
  .min(1)
  .max(BOQ_MEASURE_LABEL_MAX)
  .refine((value) => !CONTROL.test(value), 'must not contain control characters');

export const putBoqScaleSchema = z.discriminatedUnion('method', [
  z.strictObject({
    page,
    method: z.literal('points'),
    points: z.tuple([point, point]),
    /** The real distance between the two points, in millimetres. */
    distanceMm: z.number().positive().max(10_000_000).multipleOf(0.01),
  }),
  z.strictObject({
    page,
    method: z.literal('ratio'),
    /** For a printed scale of 1 to `ratio`. */
    ratio: z.number().min(1).max(100_000).multipleOf(0.01),
  }),
]);
export type PutBoqScale = z.infer<typeof putBoqScaleSchema>;

/** The item a measurement feeds: one of a draft revision of the company's own bill. */
const link = z.strictObject({ billId: z.uuid(), itemId: z.uuid() }).nullable();

const measurementFields = { multiplier, isDeduction: z.boolean(), label, link };

export const createBoqMeasurementSchema = z.strictObject({
  page,
  kind: z.enum(BOQ_MEASURE_KINDS),
  points,
  ...measurementFields,
});
export type CreateBoqMeasurement = z.infer<typeof createBoqMeasurementSchema>;

/** The points and the kind of a measurement do not change: a wrong outline is drawn again. */
export const updateBoqMeasurementSchema = z.strictObject(measurementFields);
export type UpdateBoqMeasurement = z.infer<typeof updateBoqMeasurementSchema>;

export const boqMeasurementSchema = z.strictObject({
  id: z.uuid(),
  page,
  kind: z.enum(BOQ_MEASURE_KINDS),
  points,
  multiplier: z.number().nullable(),
  isDeduction: z.boolean(),
  label: z.string(),
  value: z.string(),
  unit: z.enum(BOQ_MEASURE_UNITS),
  /** The item it feeds, as the latest revision of the bill has it; `null` when that has none. */
  item: z.strictObject({ billId: z.uuid(), itemId: z.uuid(), itemNo: z.string() }).nullable(),
  rowVersion: z.int().min(1),
});
export type BoqMeasurement = z.infer<typeof boqMeasurementSchema>;

export const boqScaleSchema = z.strictObject({
  method: z.enum(BOQ_SCALE_METHODS),
  points: z.tuple([point, point]).nullable(),
  distanceMm: z.number().nullable(),
  ratio: z.number().nullable(),
  mmPerPoint: z.number(),
  rowVersion: z.int().min(1),
});
export type BoqScale = z.infer<typeof boqScaleSchema>;

export const boqSheetMeasuresSchema = z.strictObject({
  page,
  /** The page in points; `null` until the file was measured, and nothing is drawn on it then. */
  size: z.strictObject({ width: z.number(), height: z.number() }).nullable(),
  scale: boqScaleSchema.nullable(),
  measurements: z.array(boqMeasurementSchema).max(BOQ_MEASUREMENTS_MAX),
  /** A newer revision of the drawing is published than the one measured on. */
  isSuperseded: z.boolean(),
  mayMeasure: z.boolean(),
});
export type BoqSheetMeasures = z.infer<typeof boqSheetMeasuresSchema>;

export const boqSheetMeasuresQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(2000),
});

export const boqMeasuredItemSchema = z.strictObject({
  itemId: z.uuid(),
  measurements: z.int().min(1),
  /** In the item's unit; `null` when the units do not fit or more is deducted than measured. */
  total: z.string().nullable(),
  /** The drawings measured on, each with its revision. */
  sources: z.array(
    z.strictObject({
      drawingId: z.uuid(),
      revisionId: z.uuid(),
      number: z.string(),
      revisionCode: z.string(),
      isSuperseded: z.boolean(),
    }),
  ),
});
export type BoqMeasuredItem = z.infer<typeof boqMeasuredItemSchema>;

export const boqMeasuredSchema = z.strictObject({ items: z.array(boqMeasuredItemSchema) });
export type BoqMeasured = z.infer<typeof boqMeasuredSchema>;

const SHEET = '/v1/projects/{projectId}/boq-measure/drawings/{drawingId}/revisions/{revisionId}';
const ONE = `${SHEET}/measurements/{measurementId}`;

export const getBoqSheetMeasuresRoute = defineRoute({
  operationId: 'getBoqSheetMeasures',
  method: 'get',
  path: SHEET,
  summary: 'The scale and measurements of the caller’s company on one page of a drawing',
  tags: boqTags,
  responses: {
    200: { description: 'What was measured.', schema: boqSheetMeasuresSchema },
    ...boqProblems.read,
  },
});

export const putBoqScaleRoute = defineRoute({
  operationId: 'putBoqScale',
  method: 'put',
  path: `${SHEET}/scale`,
  summary: 'Set the scale of a page (`If-Match` once it has one); measurements are computed anew',
  tags: boqTags,
  responses: { 200: { description: 'The scale.', schema: boqScaleSchema }, ...boqProblems.write },
});

export const createBoqMeasurementRoute = defineRoute({
  operationId: 'createBoqMeasurement',
  method: 'post',
  path: `${SHEET}/measurements`,
  summary: 'Measure a length, an area or a count',
  tags: boqTags,
  responses: {
    201: { description: 'The measurement.', schema: boqMeasurementSchema },
    ...boqProblems.write,
  },
});

export const updateBoqMeasurementRoute = defineRoute({
  operationId: 'updateBoqMeasurement',
  method: 'put',
  path: ONE,
  summary: 'Change the label, multiplier, deduction or item of a measurement (`If-Match`)',
  tags: boqTags,
  responses: {
    200: { description: 'The measurement.', schema: boqMeasurementSchema },
    ...boqProblems.write,
  },
});

export const deleteBoqMeasurementRoute = defineRoute({
  operationId: 'deleteBoqMeasurement',
  method: 'delete',
  path: ONE,
  summary: 'Remove a measurement (`If-Match`)',
  tags: boqTags,
  responses: { 204: { description: 'Removed.', schema: z.never() }, ...boqProblems.write },
});

export const listBoqMeasuredRoute = defineRoute({
  operationId: 'listBoqMeasured',
  method: 'get',
  path: `${BOQ_BILL_PATH}/measured`,
  summary: 'What the caller’s company measured for the items of the latest revision',
  tags: boqTags,
  responses: {
    200: { description: 'By item.', schema: boqMeasuredSchema },
    ...boqProblems.read,
  },
});

export const carryBoqMeasuredRoute = defineRoute({
  operationId: 'carryBoqMeasured',
  method: 'put',
  path: `${BOQ_ITEM_PATH}/measured-quantity`,
  summary: 'Set the quantity of a draft item to the sum of its measurements (`If-Match`)',
  tags: boqTags,
  responses: {
    200: {
      description: 'The quantity set.',
      schema: z.strictObject({ quantity: z.string(), rowVersion: z.int().min(1) }),
    },
    ...boqProblems.write,
  },
});
