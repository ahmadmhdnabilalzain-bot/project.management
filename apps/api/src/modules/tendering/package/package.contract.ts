import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { CRITERION_KINDS } from '../../../platform/database/schema/index.js';
import { BASE, common, problem, tags, tenderSchema } from '../tendering.contract.js';

export const MAX_CRITERIA = 50;
export const MAX_DOCUMENTS = 500;
export const MAX_BOQ_ITEMS = 2000;
/** Where the bill is replaced, and the room its largest size needs: every text at full length. */
export const BOQ_ITEMS_PATH = '/v1/projects/:projectId/tenders/:tenderId/boq-items';
export const BOQ_BODY_LIMIT_BYTES = 8_388_608;
export const MAX_BOQ_PAGE = 500;
export const DEFAULT_BOQ_PAGE = 100;

/** The same bounds as the CHECK constraints of the two tables. */
const label = z.string().trim().min(1).max(200);
const description = z.string().trim().min(1).max(1000);

const inEitherLanguage = (path: string) => ({
  error: 'a text in English or Arabic',
  path: [path],
});

const criterion = z
  .strictObject({
    kind: z.enum(CRITERION_KINDS),
    labelEn: label.optional(),
    labelAr: label.optional(),
    maxScore: z.number().int().min(1).max(1000),
    weightPct: z.number().int().min(0).max(100),
    isPassFail: z.boolean().default(false),
  })
  .refine(
    (row) => row.labelEn !== undefined || row.labelAr !== undefined,
    inEitherLanguage('labelEn'),
  )
  .refine((row) => !row.isPassFail || row.weightPct === 0, {
    error: 'nothing for a pass or fail criterion',
    path: ['weightPct'],
  });

/** A quantity as text, so that no binary fraction rounds it: up to 14 digits and 4 decimals. */
const quantity = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'a number with at most 4 decimals')
  .refine((value) => Number(value) > 0, 'a quantity above zero');

const boqItem = z
  .strictObject({
    itemNo: z.string().trim().min(1).max(30),
    section: z.string().trim().min(1).max(120).optional(),
    descriptionEn: description.optional(),
    descriptionAr: description.optional(),
    uom: z.string().trim().min(1).max(20),
    quantity,
    isProvisional: z.boolean().default(false),
    isAlternative: z.boolean().default(false),
  })
  .refine(
    (row) => row.descriptionEn !== undefined || row.descriptionAr !== undefined,
    inEitherLanguage('descriptionEn'),
  );

export const replaceCriteriaRequestSchema = z.strictObject({
  criteria: z.array(criterion).max(MAX_CRITERIA),
});
export type ReplaceCriteriaRequest = z.infer<typeof replaceCriteriaRequestSchema>;

export const replaceBoqRequestSchema = z.strictObject({
  items: z
    .array(boqItem)
    .max(MAX_BOQ_ITEMS)
    .refine((items) => new Set(items.map((item) => item.itemNo)).size === items.length, {
      error: 'each item number once',
    }),
});
export type ReplaceBoqRequest = z.infer<typeof replaceBoqRequestSchema>;

export const replaceItemsRequestSchema = z.strictObject({
  items: z
    .array(z.strictObject({ drawingRevisionId: z.uuid() }))
    .max(MAX_DOCUMENTS)
    .refine((items) => new Set(items.map((i) => i.drawingRevisionId)).size === items.length, {
      error: 'each drawing revision once',
    }),
});
export type ReplaceItemsRequest = z.infer<typeof replaceItemsRequestSchema>;

export const boqQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_BOQ_PAGE).default(DEFAULT_BOQ_PAGE),
  cursor: z
    .string()
    .regex(/^\d{1,6}$/)
    .transform(Number)
    .optional(),
});
export type BoqQuery = z.infer<typeof boqQuerySchema>;

export const criterionResponse = z.object({
  id: z.uuid(),
  kind: z.enum(CRITERION_KINDS),
  labelEn: z.string().nullable(),
  labelAr: z.string().nullable(),
  maxScore: z.number().int(),
  weightPct: z.number().int(),
  isPassFail: z.boolean(),
});

export const boqItemResponse = z.object({
  id: z.uuid(),
  itemNo: z.string(),
  section: z.string().nullable(),
  descriptionEn: z.string().nullable(),
  descriptionAr: z.string().nullable(),
  uom: z.string(),
  quantity: z.string(),
  isProvisional: z.boolean(),
  isAlternative: z.boolean(),
});

const page = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });
export const criteriaListSchema = z.object({ data: z.array(criterionResponse), page });
export type CriteriaListResponse = z.infer<typeof criteriaListSchema>;
export const boqListSchema = z.object({ data: z.array(boqItemResponse), page });
export type BoqListResponse = z.infer<typeof boqListSchema>;

export const itemListSchema = z.object({
  data: z.array(z.object({ id: z.uuid(), drawingRevisionId: z.uuid() })),
  page,
});
export type ItemListResponse = z.infer<typeof itemListSchema>;

const ONE = `${BASE}/{tenderId}`;
const written = { description: 'The tender at its new version.', schema: tenderSchema };
const writeProblems = {
  409: problem('STALE_VERSION.'),
  422: problem('STAGE_GATE_CLOSED, TENDER_NOT_DRAFT or MONEY_IN_TEXT.'),
  428: problem('PRECONDITION_REQUIRED.'),
  ...common,
};

export const listCriteriaRoute = defineRoute({
  operationId: 'listTenderCriteria',
  method: 'get',
  path: `${ONE}/criteria`,
  summary: 'What the bids of a tender are scored on',
  tags,
  responses: { 200: { description: 'All of them.', schema: criteriaListSchema }, ...common },
});

export const replaceCriteriaRoute = defineRoute({
  operationId: 'replaceTenderCriteria',
  method: 'put',
  path: `${ONE}/criteria`,
  summary: 'Replace the criteria of a draft',
  tags,
  responses: { 200: written, ...writeProblems },
});

export const listBoqRoute = defineRoute({
  operationId: 'listTenderBoqItems',
  method: 'get',
  path: `${ONE}/boq-items`,
  summary: 'The bill of quantities of a tender, quantities only',
  tags,
  responses: { 200: { description: 'A page.', schema: boqListSchema }, ...common },
});

export const replaceBoqRoute = defineRoute({
  operationId: 'replaceTenderBoqItems',
  method: 'put',
  path: `${ONE}/boq-items`,
  summary: 'Replace the bill of quantities of a draft',
  tags,
  responses: { 200: written, ...writeProblems },
});

export const listItemsRoute = defineRoute({
  operationId: 'listTenderItems',
  method: 'get',
  path: `${ONE}/items`,
  summary: 'The drawings picked for a tender package',
  tags,
  responses: { 200: { description: 'All of them.', schema: itemListSchema }, ...common },
});

export const replaceItemsRoute = defineRoute({
  operationId: 'replaceTenderItems',
  method: 'put',
  path: `${ONE}/items`,
  summary: 'Pick the drawings of a draft: published revisions issued for tender',
  tags,
  responses: {
    200: written,
    ...writeProblems,
    422: problem(
      'STAGE_GATE_CLOSED, TENDER_NOT_DRAFT, REFERENCE_INVALID or ITEM_NOT_ISSUED_FOR_TENDER.',
    ),
  },
});
