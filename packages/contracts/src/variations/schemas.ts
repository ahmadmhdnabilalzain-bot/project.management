/**
 * Wire shapes of the variation register (design variations-and-deviations §3 and §11.1).
 *
 * The register shapes hold no money: no amount, no currency, no key ending in `Minor`. A price
 * travels only in `variationPriceSchema` and the approval policy, which the two contracting parties
 * alone are answered (L-086, L-090).
 */
import { z } from 'zod';
import { PRICING_BASES } from '../contract/values.js';
import { typedLine } from '../typed-line.js';
import { moneyFreeText } from '../money-guard/zod.js';
import {
  EARLY_WARNING_RECIPIENTS,
  VALUATION_BASES,
  VARIATION_ACTIONS,
  VARIATION_CAUSES,
  VARIATION_ORIGINS,
  VARIATION_STATUSES,
} from './values.js';

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4000;
const MAX_JUSTIFICATION = 4000;
/** Ten years: a longer time effect is a typing slip. */
export const VARIATION_MAX_DAYS = 3650;
export const VARIATION_PAGE_MAX = 100;
const VARIATION_PAGE_DEFAULT = 50;

const title = typedLine(MAX_TITLE);
const description = moneyFreeText(z.string().trim().max(MAX_DESCRIPTION));
const days = z.int().min(0).max(VARIATION_MAX_DAYS);
const language = z.enum(['en', 'ar']);
const disciplineCode = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const date = z.iso.date();
/** Integer minor units (conventions §7.4); negative for a net omission. */
const signedMinor = z.int();
const currency = z.string().regex(/^[A-Z]{3}$/);

const editable = {
  titleEn: title.nullable(),
  titleAr: title.nullable(),
  description,
  lang: language,
  cause: z.enum(VARIATION_CAUSES),
  timeEffectDaysClaimed: days.nullable(),
  affectsCompletion: z.boolean(),
  /** The trade and the place of the change, where it has one. */
  disciplineCode: disciplineCode.nullable(),
  locationNodeId: z.uuid().nullable(),
};

export const createVariationSchema = z
  .strictObject({
    contractId: z.uuid(),
    titleEn: editable.titleEn.default(null),
    titleAr: editable.titleAr.default(null),
    description: editable.description.default(''),
    lang: editable.lang,
    cause: editable.cause,
    timeEffectDaysClaimed: editable.timeEffectDaysClaimed.default(null),
    affectsCompletion: editable.affectsCompletion.default(false),
    disciplineCode: editable.disciplineCode.default(null),
    locationNodeId: editable.locationNodeId.default(null),
  })
  .refine((body) => body.titleEn !== null || body.titleAr !== null, {
    path: ['titleEn'],
    error: 'Give a title in English or in Arabic.',
  });

export const editVariationSchema = z
  .strictObject(editable)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

export const serveEarlyWarningSchema = z.strictObject({
  awarenessDate: date,
  servedOn: date,
  servedTo: z.enum(EARLY_WARNING_RECIPIENTS),
});

export const variationSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  ref: z.string().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  origin: z.enum(VARIATION_ORIGINS),
  cause: z.enum(VARIATION_CAUSES),
  status: z.enum(VARIATION_STATUSES),
  /** That there is a price. Never how much. */
  hasCost: z.boolean(),
  timeEffectDaysClaimed: days.nullable(),
  affectsCompletion: z.boolean(),
  disciplineCode: z.string().nullable(),
  locationNodeId: z.uuid().nullable(),
  /** `null` until it is submitted. */
  ownerApprovalRequired: z.boolean().nullable(),
  raisedByOrganisationId: z.uuid(),
  createdAt: z.iso.datetime(),
  submittedAt: z.iso.datetime().nullable(),
  rowVersion: z.int(),
});

export const variationDetailSchema = variationSchema.extend({
  description: z.string(),
  lang: language,
  earlyWarning: z
    .strictObject({
      awarenessDate: date,
      servedOn: date,
      servedTo: z.enum(EARLY_WARNING_RECIPIENTS),
    })
    .nullable(),
  actions: z.array(z.enum(VARIATION_ACTIONS)),
  /**
   * Whether this reader may open the price. A screen asks for it only then, so that a refusal in
   * the audit log means somebody tried.
   */
  mayReadPrice: z.boolean(),
  /** When the last approval was given. Never what was approved: that is the price's. */
  decidedAt: z.iso.datetime().nullable(),
  /** The step the reader may decide now, through the workflow decision route; `null` for others. */
  openStep: z.strictObject({ stepId: z.uuid(), rowVersion: z.int() }).nullable(),
});

export const variationListQuerySchema = z.strictObject({
  status: z.enum(VARIATION_STATUSES).optional(),
  cause: z.enum(VARIATION_CAUSES).optional(),
  contractId: z.uuid().optional(),
  hasCost: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(VARIATION_PAGE_MAX).default(VARIATION_PAGE_DEFAULT),
  cursor: z.string().max(512).optional(),
});

export const variationListSchema = z.strictObject({
  items: z.array(variationSchema),
  nextCursor: z.string().nullable(),
});

/** The contractor's figures. Free text here may discuss price: only the two parties read it. */
export const variationPriceInputSchema = z.strictObject({
  currency,
  estimatedMinor: signedMinor.nullable(),
  quotedMinor: signedMinor.nullable(),
  valuationBasis: z.enum(VALUATION_BASES).nullable(),
  justification: z.string().trim().max(MAX_JUSTIFICATION),
});

export const variationPriceSchema = variationPriceInputSchema.extend({ rowVersion: z.int() });

export const variationCostEntrySchema = z.strictObject({
  cycleNo: z.int(),
  kind: z.enum(['estimate', 'quotation', 'revised_quotation']),
  amountMinor: signedMinor,
  currency,
  enteredAt: z.iso.datetime(),
});
export const variationCostEntryListSchema = z.strictObject({
  items: z.array(variationCostEntrySchema),
});

/** When the owner has to approve, set per contract by the employer (§3.5). */
export const approvalPolicyInputSchema = z.strictObject({
  currency,
  engineerAuthorityMinor: z.int().min(0).nullable(),
  ownerReservedCauses: z.array(z.enum(VARIATION_CAUSES)).max(VARIATION_CAUSES.length),
  ownerApprovalAlways: z
    .boolean()
    .describe(
      'false will let the consultant sign an approval within the delegated authority. Until a variation can be signed only true is taken.',
    ),
});

export const approvalPolicySchema = approvalPolicyInputSchema.extend({
  pricingBasis: z.enum(PRICING_BASES).nullable(),
  rowVersion: z.int(),
});

export type CreateVariation = z.infer<typeof createVariationSchema>;
export type EditVariation = z.infer<typeof editVariationSchema>;
export type ServeEarlyWarning = z.infer<typeof serveEarlyWarningSchema>;
export type Variation = z.infer<typeof variationSchema>;
export type VariationDetail = z.infer<typeof variationDetailSchema>;
export type VariationList = z.infer<typeof variationListSchema>;
export type VariationListQuery = z.infer<typeof variationListQuerySchema>;
export type VariationPriceInput = z.infer<typeof variationPriceInputSchema>;
export type VariationPrice = z.infer<typeof variationPriceSchema>;
export type VariationCostEntryList = z.infer<typeof variationCostEntryListSchema>;
export type ApprovalPolicyInput = z.infer<typeof approvalPolicyInputSchema>;
export type ApprovalPolicy = z.infer<typeof approvalPolicySchema>;
