/**
 * Wire shapes of a subcontract variation (design variations-and-deviations §3.4). The whole record
 * is the subcontract's parties' alone (class CON), so its words, titles included, may hold an
 * amount: there is no one to hide it from.
 */
import { z } from 'zod';
import { typedTitle } from '../typed-text.js';
import { visibleTextSchema } from '../visible-text.js';
import { VARIATION_CAUSES } from './values.js';

/** Submission and the chain are not built: a record is a draft until its contractor withdraws it. */
export const SUBCONTRACT_VARIATION_STATUSES = ['draft', 'withdrawn'] as const;
export const SUBCONTRACT_VARIATION_ORIGINS = [
  'subcontractor_request',
  'contractor_instruction',
] as const;

const MAX_TITLE = 200;
const MAX_TEXT = 4000;
export const SUBCONTRACT_VARIATION_PAGE_MAX = 100;
const PAGE_DEFAULT = 50;

const editable = {
  titleEn: typedTitle(MAX_TITLE).nullable(),
  titleAr: typedTitle(MAX_TITLE).nullable(),
  description: z.union([z.literal(''), visibleTextSchema(MAX_TEXT)]),
  lang: z.enum(['en', 'ar']),
  origin: z.enum(SUBCONTRACT_VARIATION_ORIGINS),
  cause: z.enum(VARIATION_CAUSES),
  /** Days on the subcontract. It is not an extension of the main contract. */
  timeEffectDaysClaimed: z.int().min(0).max(3650).nullable(),
};

export const createSubcontractVariationSchema = z
  .strictObject({
    titleEn: editable.titleEn.default(null),
    titleAr: editable.titleAr.default(null),
    description: editable.description.default(''),
    lang: editable.lang,
    origin: editable.origin,
    cause: editable.cause,
    timeEffectDaysClaimed: editable.timeEffectDaysClaimed.default(null),
  })
  .refine((body) => body.titleEn !== null || body.titleAr !== null, {
    path: ['titleEn'],
    error: 'Give a title in English or in Arabic.',
  });

export const editSubcontractVariationSchema = z
  .strictObject(editable)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

export const subcontractVariationSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  description: z.string(),
  lang: z.enum(['en', 'ar']),
  origin: z.enum(SUBCONTRACT_VARIATION_ORIGINS),
  cause: z.enum(VARIATION_CAUSES),
  status: z.enum(SUBCONTRACT_VARIATION_STATUSES),
  timeEffectDaysClaimed: z.int().nullable(),
  createdAt: z.iso.datetime(),
  rowVersion: z.int(),
});

export const subcontractVariationListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(SUBCONTRACT_VARIATION_PAGE_MAX).default(PAGE_DEFAULT),
  cursor: z.string().max(512).optional(),
});

export const subcontractVariationListSchema = z.strictObject({
  items: z.array(subcontractVariationSchema),
  nextCursor: z.string().nullable(),
});

export type CreateSubcontractVariation = z.infer<typeof createSubcontractVariationSchema>;
export type EditSubcontractVariation = z.infer<typeof editSubcontractVariationSchema>;
export type SubcontractVariation = z.infer<typeof subcontractVariationSchema>;
export type SubcontractVariationList = z.infer<typeof subcontractVariationListSchema>;
export type SubcontractVariationListQuery = z.infer<typeof subcontractVariationListQuerySchema>;
