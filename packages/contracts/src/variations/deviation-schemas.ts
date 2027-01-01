/**
 * Wire shapes of the deviation register (design variations-and-deviations §4 and §11.3). The
 * register shapes hold no money; the cost effect travels only in `deviationCostSchema`.
 */
import { z } from 'zod';
import { typedLine } from '../typed-line.js';
import { moneyFreeText } from '../money-guard/zod.js';
import {
  DEVIATION_ACTIONS,
  DEVIATION_CATEGORIES,
  DEVIATION_SEVERITIES,
  DEVIATION_SOURCE_KINDS,
  DEVIATION_STATUSES,
  RAISABLE_DEVIATION_KINDS,
} from './values.js';

const MAX_TITLE = 200;
const MAX_TEXT = 4000;
const MAX_CLAUSE = 100;
const PAGE_MAX = 100;
const PAGE_DEFAULT = 50;

const title = typedLine(MAX_TITLE);
const description = moneyFreeText(z.string().trim().max(MAX_TEXT));
const reason = moneyFreeText(z.string().trim().min(1).max(MAX_TEXT));
const language = z.enum(['en', 'ar']);

const finding = {
  titleEn: title.nullable(),
  titleAr: title.nullable(),
  description,
  lang: language,
  category: z.enum(DEVIATION_CATEGORIES),
  severity: z.enum(DEVIATION_SEVERITIES),
  specSectionRef: moneyFreeText(z.string().trim().max(MAX_CLAUSE)).nullable(),
  affectsAuthorityApproval: z.boolean(),
  disciplineCode: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,32}$/)
    .nullable(),
  locationNodeId: z.uuid().nullable(),
};

export const createDeviationSchema = z
  .strictObject({
    contractId: z.uuid(),
    sourceKind: z.enum(RAISABLE_DEVIATION_KINDS),
    ...finding,
    titleEn: finding.titleEn.default(null),
    titleAr: finding.titleAr.default(null),
    description: finding.description.default(''),
    specSectionRef: finding.specSectionRef.default(null),
    affectsAuthorityApproval: finding.affectsAuthorityApproval.default(false),
    disciplineCode: finding.disciplineCode.default(null),
    locationNodeId: finding.locationNodeId.default(null),
  })
  .refine((body) => body.titleEn !== null || body.titleAr !== null, {
    path: ['titleEn'],
    error: 'Give a title in English or in Arabic.',
  });

export const editDeviationSchema = z
  .strictObject(finding)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' });

export const deviationReasonSchema = z.strictObject({ reason });

/**
 * What the assessing consultant states before the chain starts (design §5.4): how grave it is, and
 * the clause it departs from where the raiser named none.
 */
export const startDeviationAssessmentSchema = z.strictObject({
  severity: finding.severity,
  affectsAuthorityApproval: finding.affectsAuthorityApproval,
  specSectionRef: moneyFreeText(z.string().trim().min(1).max(MAX_CLAUSE)).optional(),
});

export const deviationSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  ref: z.string().nullable(),
  sourceKind: z.enum(DEVIATION_SOURCE_KINDS),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  category: z.enum(DEVIATION_CATEGORIES),
  severity: z.enum(DEVIATION_SEVERITIES),
  status: z.enum(DEVIATION_STATUSES),
  /** That there is a cost effect. Never how much. */
  hasCost: z.boolean(),
  affectsAuthorityApproval: z.boolean(),
  /** `null` until it is assessed. */
  ownerApprovalRequired: z.boolean().nullable(),
  specSectionRef: z.string().nullable(),
  disciplineCode: z.string().nullable(),
  locationNodeId: z.uuid().nullable(),
  raisedByOrganisationId: z.uuid(),
  createdAt: z.iso.datetime(),
  rowVersion: z.int(),
});

export const deviationDetailSchema = deviationSchema.extend({
  description: z.string(),
  lang: language,
  actions: z.array(z.enum(DEVIATION_ACTIONS)),
  /** The step of the chain this caller may decide, through the workflow routes. */
  openStep: z.strictObject({ stepId: z.uuid(), rowVersion: z.int() }).nullable(),
});

export const deviationListQuerySchema = z.strictObject({
  status: z.enum(DEVIATION_STATUSES).optional(),
  sourceKind: z.enum(DEVIATION_SOURCE_KINDS).optional(),
  severity: z.enum(DEVIATION_SEVERITIES).optional(),
  category: z.enum(DEVIATION_CATEGORIES).optional(),
  hasCost: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
  cursor: z.string().max(512).optional(),
});

export const deviationListSchema = z.strictObject({
  items: z.array(deviationSchema),
  nextCursor: z.string().nullable(),
});

/** Signed minor units: a saving is negative. The notes may discuss price: two parties read them. */
export const deviationCostInputSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  costImpactMinor: z.int(),
  contractorShareMinor: z.int().nullable(),
  notes: z.string().trim().max(MAX_TEXT),
});

export const deviationCostSchema = deviationCostInputSchema.extend({ rowVersion: z.int() });

export type CreateDeviation = z.infer<typeof createDeviationSchema>;
export type EditDeviation = z.infer<typeof editDeviationSchema>;
export type DeviationReason = z.infer<typeof deviationReasonSchema>;
export type StartDeviationAssessment = z.infer<typeof startDeviationAssessmentSchema>;
export type Deviation = z.infer<typeof deviationSchema>;
export type DeviationDetail = z.infer<typeof deviationDetailSchema>;
export type DeviationList = z.infer<typeof deviationListSchema>;
export type DeviationListQuery = z.infer<typeof deviationListQuerySchema>;
export type DeviationCostInput = z.infer<typeof deviationCostInputSchema>;
export type DeviationCost = z.infer<typeof deviationCostSchema>;
