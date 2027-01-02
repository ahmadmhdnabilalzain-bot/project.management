/**
 * What a submittal offers against the requirements of one system, and how the two compare
 * (docs/design/specified-against-submitted.md sections 2.1 and 2.4). The shapes are those
 * `@pm/spec-compare` compares.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  CERTIFICATE_KINDS,
  MAX_REQUIREMENT_CERTIFICATES,
  MAX_REQUIREMENT_CLAUSES,
  requirementCertificateSchema,
  requirementClauseSchema,
  requirementMakerSchema,
} from './requirements.js';
import { submittalDetailSchema } from './submittals.js';

const short = (max: number) => moneyFreeText(z.string().trim().min(1).max(max));
const named = (max: number) => short(max).nullable().default(null);

/** A value as the data sheet states it. Which field counts follows the kind of the clause. */
export const offeredValueSchema = z.strictObject({
  clause: short(32),
  number: z.number().optional(),
  unit: short(24).optional(),
  text: short(500).optional(),
  yes: z.boolean().optional(),
  standards: z.array(short(120)).min(1).max(30).optional(),
  /** The page of the data sheet that shows it. */
  page: z.int().min(1).max(10_000).optional(),
  /** Another standard or product is claimed to be equivalent: a person judges it. */
  claimsEquivalence: z.boolean().optional(),
});
export type OfferedClause = z.infer<typeof offeredValueSchema>;

export const offeredCertificateSchema = z.strictObject({
  kind: z.enum(CERTIFICATE_KINDS),
  number: short(80),
  expiresOn: z.iso.date().nullable().default(null),
});
export type OfferedCertificate = z.infer<typeof offeredCertificateSchema>;

const once =
  <T>(key: (row: T) => string) =>
  (rows: readonly T[]) =>
    new Set(rows.map(key)).size === rows.length;

/** The whole offer: a save replaces what was there. */
export const saveOfferSchema = z.strictObject({
  systemId: z.uuid(),
  maker: named(120),
  model: named(120),
  origin: named(80),
  supplierName: named(120),
  values: z
    .array(offeredValueSchema)
    .max(MAX_REQUIREMENT_CLAUSES)
    .refine(
      once<OfferedClause>((row) => row.clause),
      { error: 'A clause is answered twice.' },
    ),
  certificates: z.array(offeredCertificateSchema).max(MAX_REQUIREMENT_CERTIFICATES),
});
export type SaveOffer = z.infer<typeof saveOfferSchema>;

export const VERDICTS = ['complies', 'better', 'deviates', 'missing', 'judge'] as const;
export const JUDGE_REASONS = [
  'text_requirement',
  'unit_not_comparable',
  'wrong_value_type',
  'equivalence_claimed',
  'qualified',
  'rating_mixed',
] as const;
export const MAKER_STANDINGS = ['listed', 'equal_proposed', 'not_listed', 'not_stated'] as const;
export const REVISION_CHANGES = [
  'resolved',
  'answered',
  'new_problem',
  'still_open',
  'changed',
  'unchanged',
] as const;

const count = z.number().int().min(0);

export const comparisonResultSchema = z.object({
  clauses: z.array(
    z.object({
      clause: z.string(),
      verdict: z.enum(VERDICTS),
      reason: z.enum(JUDGE_REASONS).optional(),
    }),
  ),
  maker: z.enum(MAKER_STANDINGS),
  summary: z.object({
    total: count,
    complies: count,
    better: count,
    deviates: count,
    missing: count,
    judge: count,
    mandatoryOpen: count,
  }),
  /** Clauses the offer speaks about that the requirements do not have. */
  unrequested: z.array(z.string()),
});
export type ComparisonResult = z.infer<typeof comparisonResultSchema>;

/** Why an approval stands although a mandatory clause is not met. */
export const clauseReasonSchema = z.strictObject({ clause: short(32), reason: short(500) });
export type ClauseReason = z.infer<typeof clauseReasonSchema>;

export const clauseReasonsSchema = z
  .array(clauseReasonSchema)
  .max(MAX_REQUIREMENT_CLAUSES)
  .refine(
    once<ClauseReason>((row) => row.clause),
    { error: 'A clause has two reasons.' },
  );

export const offerWarningSchema = z.discriminatedUnion('kind', [
  /** A material submittal without an offer: nothing was compared with the requirements. */
  z.object({ kind: z.literal('nothing_offered') }),
  z.object({ kind: z.literal('mandatory_missing'), clause: z.string() }),
  z.object({ kind: z.literal('maker_not_listed') }),
  z.object({ kind: z.literal('certificate_missing'), certificate: z.enum(CERTIFICATE_KINDS) }),
  z.object({ kind: z.literal('certificate_expired'), certificate: z.enum(CERTIFICATE_KINDS) }),
]);
export type OfferWarning = z.infer<typeof offerWarningSchema>;

export const comparisonSchema = z.object({
  /** Null until the submitting company has said what it offers. */
  offer: saveOfferSchema
    .extend({ systemCode: z.string(), nameEn: z.string(), nameAr: z.string() })
    .nullable(),
  /** The revision of the requirements compared with: the pinned one once the round is sent. */
  requirements: z
    .object({
      revisionNo: z.number().int(),
      orEqual: z.boolean(),
      clauses: z.array(requirementClauseSchema),
      makers: z.array(requirementMakerSchema),
      certificates: z.array(requirementCertificateSchema),
    })
    .nullable(),
  result: comparisonResultSchema.nullable(),
  /** What the offer is warned of. A warning stops nothing. */
  warnings: z.array(offerWarningSchema),
  /** What changed against the offer of the round before, when there was one for the system. */
  changes: z.array(z.object({ clause: z.string(), change: z.enum(REVISION_CHANGES) })).nullable(),
  /** What the consultant's decision recorded. Null before it. */
  decided: z
    .object({ reasons: z.array(clauseReasonSchema), acceptedEqual: z.boolean() })
    .nullable(),
});
export type SubmittalComparison = z.infer<typeof comparisonSchema>;

const ITEM = '/v1/projects/{projectId}/submittals/{submittalId}';
const tags = ['submittals'];

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const saveOfferRoute = defineRoute({
  operationId: 'saveSubmittalOffer',
  method: 'put',
  path: `${ITEM}/offer`,
  summary: 'Say what a draft offers against the requirements. Needs `If-Match` of the submittal.',
  tags,
  responses: {
    200: { description: 'The draft', schema: submittalDetailSchema },
    400: problem('Invalid request, or the text holds an amount'),
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
    409: problem('Changed by someone else'),
    422: problem('Not a draft of a material submittal, or the system is not issued'),
    428: problem('`If-Match` is missing'),
  },
});

export const getComparisonRoute = defineRoute({
  operationId: 'getSubmittalComparison',
  method: 'get',
  path: `${ITEM}/revisions/{revisionId}/comparison`,
  summary: 'The offer of one revision against the requirements, clause by clause.',
  tags,
  responses: {
    200: { description: 'The comparison', schema: comparisonSchema },
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
  },
});
