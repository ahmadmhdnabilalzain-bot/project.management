/**
 * Rate analysis (`docs/design/bill-of-quantities.md` section 7): what a unit of an item is built
 * from. Private to the company that owns the bill; only the resulting price is ever sent.
 */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { BOQ_ITEM_PATH, boqProblems, boqTags } from './route-parts.js';
import { boqItemPriceSchema } from './schemas.js';
import {
  BOQ_COMPONENT_KINDS,
  BOQ_COMPONENT_NAME_MAX,
  BOQ_COMPONENTS_MAX,
  BOQ_COMPONENTS_WITH_UPLIFT,
  BOQ_CURRENCY,
  BOQ_MINOR_MAX,
  BOQ_UNIT_MAX,
  BOQ_UPLIFT_MAX_BP,
} from './values.js';

const minor = z.int().min(0).max(BOQ_MINOR_MAX);
/** `numeric(18,6)`: above zero, six decimals at most. */
const perUnit = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, 'A quantity with at most six decimals.')
  .refine((text) => /[1-9]/.test(text), 'A quantity above zero.');

export const boqComponentSchema = z
  .strictObject({
    kind: z.enum(BOQ_COMPONENT_KINDS),
    name: z.string().trim().min(1).max(BOQ_COMPONENT_NAME_MAX),
    unit: z.string().trim().min(1).max(BOQ_UNIT_MAX),
    quantity: perUnit,
    unitCostMinor: minor,
    upliftBp: z.int().min(0).max(BOQ_UPLIFT_MAX_BP),
  })
  .refine((part) => part.upliftBp === 0 || BOQ_COMPONENTS_WITH_UPLIFT.includes(part.kind), {
    path: ['upliftBp'],
    error: 'Only labour and material carry an addition.',
  });
export type BoqComponent = z.infer<typeof boqComponentSchema>;

/** The whole build-up; no component removes it. */
export const putBoqBuildUpSchema = z.strictObject({
  currency: z.literal(BOQ_CURRENCY),
  components: z.array(boqComponentSchema).max(BOQ_COMPONENTS_MAX),
});
export type PutBoqBuildUp = z.infer<typeof putBoqBuildUpSchema>;

export const boqBuildUpSchema = z.strictObject({
  itemId: z.uuid(),
  currency: z.literal(BOQ_CURRENCY),
  components: z.array(boqComponentSchema),
  /** Computed, never stored. */
  rateMinor: minor,
  /** For `If-Match`; null while the item has no build-up. */
  rowVersion: z.int().min(1).nullable(),
  /** Whether the price of the item is the one this build-up gave. */
  isUsed: z.boolean(),
});
export type BoqBuildUp = z.infer<typeof boqBuildUpSchema>;

const BUILD_UP = `${BOQ_ITEM_PATH}/build-up`;

export const getBoqBuildUpRoute = defineRoute({
  operationId: 'getBoqBuildUp',
  method: 'get',
  path: BUILD_UP,
  summary: 'The build-up of an item of the caller’s own bill',
  tags: boqTags,
  responses: {
    200: { description: 'The build-up.', schema: boqBuildUpSchema },
    ...boqProblems.read,
  },
});

export const putBoqBuildUpRoute = defineRoute({
  operationId: 'putBoqBuildUp',
  method: 'put',
  path: BUILD_UP,
  summary: 'Save the build-up of a draft item (`If-Match` once it has one)',
  tags: boqTags,
  responses: {
    200: { description: 'The build-up.', schema: boqBuildUpSchema },
    ...boqProblems.write,
  },
});

export const applyBoqBuildUpRoute = defineRoute({
  operationId: 'applyBoqBuildUp',
  method: 'put',
  path: `${BUILD_UP}/rate`,
  summary: 'Price the item at its built-up rate (`If-Match` of the build-up)',
  tags: boqTags,
  responses: {
    200: { description: 'The price.', schema: boqItemPriceSchema },
    ...boqProblems.write,
  },
});
