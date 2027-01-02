/**
 * Baseline sets (design 02 §2.13.1): named sets of drawing revisions per discipline, frozen as the
 * reference a submission is reviewed against. A frozen set never changes; a newer set replaces it.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import { drawingDisciplineCodeSchema } from './drawings.js';

export const BASELINE_KINDS = ['tender', 'authority_approved', 'issued_for_construction'] as const;
export type BaselineKind = (typeof BASELINE_KINDS)[number];
export const BASELINE_STATUSES = ['draft', 'frozen'] as const;
export const BASELINE_ITEM_KINDS = ['drawing', 'requirements'] as const;

const authoritySchema = z.strictObject({
  authorityKey: moneyFreeText(typedLine(60)),
  approvalReference: moneyFreeText(typedLine(120)),
  stampDate: z.iso.date(),
});

export const createBaselineSetSchema = z
  .strictObject({
    kind: z.enum(BASELINE_KINDS),
    disciplineCode: drawingDisciplineCodeSchema,
    name: moneyFreeText(typedLine(120)),
    /** Who approved the set, under what number and when: for an authority-approved set only. */
    authority: authoritySchema.optional(),
    /** The frozen set of the same kind and discipline that this one replaces when frozen. */
    supersedesSetId: z.uuid().optional(),
  })
  .refine((set) => (set.kind === 'authority_approved') === (set.authority !== undefined), {
    path: ['authority'],
    error: 'An authority-approved set, and only such a set, names its approval.',
  });
export type CreateBaselineSet = z.infer<typeof createBaselineSetSchema>;

/** One revision of a drawing, or one issued revision of the requirements of a system. */
export const addBaselineItemSchema = z.union([
  z.strictObject({ drawingRevisionId: z.uuid() }),
  z.strictObject({ requirementRevisionId: z.uuid() }),
]);
export type AddBaselineItem = z.infer<typeof addBaselineItemSchema>;

export const baselineSetSchema = z.object({
  id: z.uuid(),
  kind: z.enum(BASELINE_KINDS),
  disciplineCode: z.string(),
  name: z.string(),
  status: z.enum(BASELINE_STATUSES),
  frozenAt: z.iso.datetime().nullable(),
  supersedesSetId: z.uuid().nullable(),
  /** Set once a newer set has taken its place. */
  supersededAt: z.iso.datetime().nullable(),
  authority: authoritySchema.nullable(),
  rowVersion: z.number().int(),
});
export type BaselineSet = z.infer<typeof baselineSetSchema>;

export const baselineSetItemSchema = z.discriminatedUnion('itemKind', [
  z.object({
    id: z.uuid(),
    itemKind: z.literal('drawing'),
    drawingRevisionId: z.uuid(),
    drawingRef: z.string(),
    revisionCode: z.string(),
    sheetRef: z.string().nullable(),
  }),
  z.object({
    id: z.uuid(),
    itemKind: z.literal('requirements'),
    requirementRevisionId: z.uuid(),
    systemCode: z.string(),
    /** The revision number of the requirements. */
    revisionCode: z.string(),
  }),
]);
export type BaselineSetItem = z.infer<typeof baselineSetItemSchema>;

export const baselineSetDetailSchema = baselineSetSchema.extend({
  items: z.array(baselineSetItemSchema),
});
export type BaselineSetDetail = z.infer<typeof baselineSetDetailSchema>;

export const baselineSetsSchema = z.object({ data: z.array(baselineSetSchema) });
export type BaselineSets = z.infer<typeof baselineSetsSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const refused = {
  403: problem('Not allowed'),
  404: problem('Nothing there for the caller'),
  422: problem('The set or the revision does not allow this'),
};
const sets = '/v1/projects/{projectId}/baseline-sets';
const one = `${sets}/{setId}`;
const detail = (description: string) => ({ description, schema: baselineSetDetailSchema });

export const listBaselineSetsRoute = defineRoute({
  operationId: 'listBaselineSets',
  method: 'get',
  path: sets,
  summary: 'The baseline sets of the project.',
  tags: ['drawings'],
  responses: { 200: { description: 'The sets', schema: baselineSetsSchema }, ...refused },
});

export const readBaselineSetRoute = defineRoute({
  operationId: 'readBaselineSet',
  method: 'get',
  path: one,
  summary: 'One set and the drawing revisions in it.',
  tags: ['drawings'],
  responses: { 200: detail('The set'), ...refused },
});

export const createBaselineSetRoute = defineRoute({
  operationId: 'createBaselineSet',
  method: 'post',
  path: sets,
  summary: 'Start a draft set.',
  tags: ['drawings'],
  responses: {
    201: detail('The draft'),
    400: problem('Invalid set'),
    409: problem('A set of this kind and discipline has this name'),
    ...refused,
  },
});

export const addBaselineItemRoute = defineRoute({
  operationId: 'addBaselineItem',
  method: 'post',
  path: `${one}/items`,
  summary: 'Add a drawing revision or an issued requirement revision to a draft set.',
  tags: ['drawings'],
  responses: { 200: detail('The set with the revision in it'), ...refused },
});

export const removeBaselineItemRoute = defineRoute({
  operationId: 'removeBaselineItem',
  method: 'delete',
  path: `${one}/items/{itemId}`,
  summary: 'Take a drawing revision out of a draft set.',
  tags: ['drawings'],
  responses: { 200: detail('The set without it'), ...refused },
});

export const freezeBaselineSetRoute = defineRoute({
  operationId: 'freezeBaselineSet',
  method: 'post',
  path: `${one}/freeze`,
  summary: 'Freeze a draft set. Nothing in it changes afterwards.',
  tags: ['drawings'],
  responses: {
    200: detail('The frozen set'),
    409: problem('The set has changed since it was read'),
    428: problem('If-Match is required'),
    ...refused,
  },
});
