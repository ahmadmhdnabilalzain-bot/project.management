/**
 * The register of approved samples (design material samples 3.2 and 3.3): what was approved, where
 * it applies, and whether it still stands. Project-wide, so it holds only facts that every company
 * of the project may read. No comment, review history or money.
 */
import { z } from 'zod';
import { CUSTODY_EVENT_KINDS } from './custody.js';
import { defineRoute } from '../route-contract.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { MAX_SAMPLE_LOCATIONS, problem, SAMPLE_SYSTEM_CODES } from './samples.js';

export const APPROVED_SAMPLE_STATUSES = ['current', 'superseded', 'withdrawn'] as const;
export const APPROVED_SAMPLE_OUTCOMES = ['approved', 'approved_with_comments'] as const;
export const APPROVED_SAMPLE_ACTIONS = ['edit', 'withdraw', 'custody'] as const;
export const MAX_WITHDRAWN_REASON = 1000;
export const APPROVED_SAMPLE_PAGE_SIZE = 50;

const nameSchema = z.object({ nameEn: z.string(), nameAr: z.string().nullable() });

export const approvedSampleVersionSchema = z.object({
  versionNo: z.number().int(),
  /** The approved revision of the submittal. */
  revisionNo: z.number().int(),
  outcome: z.enum(APPROVED_SAMPLE_OUTCOMES),
  /** The project's letter for the outcome, as it was then. */
  outcomeLetter: z.string(),
  approvedAt: z.iso.datetime({ offset: true }),
  approvedBy: nameSchema,
  materialNameEn: z.string().nullable(),
  materialNameAr: z.string().nullable(),
  manufacturer: z.string(),
  model: z.string(),
  colourFinish: z.string().nullable(),
  supplierName: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  boqItemRef: z.string().nullable(),
  specSection: z.string().nullable(),
});
export type ApprovedSampleVersion = z.infer<typeof approvedSampleVersionSchema>;

export const approvedSampleSchema = z.object({
  id: z.uuid(),
  /** Opens the review record for those who hold it; to others it answers "not found". */
  submittalId: z.uuid(),
  ref: z.string(),
  status: z.enum(APPROVED_SAMPLE_STATUSES),
  rowVersion: z.number().int(),
  categoryCode: z.string(),
  systemCode: z.enum(SAMPLE_SYSTEM_CODES),
  disciplineCode: z.string().nullable(),
  responsibleOrganisation: nameSchema,
  appliesProjectWide: z.boolean(),
  locations: z.array(nameSchema.extend({ id: z.uuid(), code: z.string() })),
  replaces: z.object({ id: z.uuid(), ref: z.string() }).nullable(),
  supersededBy: z.object({ id: z.uuid(), ref: z.string() }).nullable(),
  withdrawnReason: z.string().nullable(),
  /** Ended because a later revision was rejected; there is then no typed reason. */
  endedByRejection: z.boolean(),
  withdrawnAt: z.iso.datetime({ offset: true }).nullable(),
  /** The latest entry of the custody log; null until one is recorded. */
  custody: z
    .object({
      state: z.enum(CUSTODY_EVENT_KINDS),
      placeText: z.string().nullable(),
      holder: nameSchema,
      recordedAt: z.iso.datetime({ offset: true }),
    })
    .nullable(),
  /** The latest approved version. */
  current: approvedSampleVersionSchema,
});
export type ApprovedSample = z.infer<typeof approvedSampleSchema>;

export const approvedSampleDetailSchema = approvedSampleSchema.extend({
  /** Newest first. */
  versions: z.array(approvedSampleVersionSchema),
  actions: z.array(z.enum(APPROVED_SAMPLE_ACTIONS)),
  /** Whether the caller may open the review behind the entry, which is private to its parties. */
  canOpenSubmittal: z.boolean(),
});
export type ApprovedSampleDetail = z.infer<typeof approvedSampleDetailSchema>;

/** `at`: the entries that name the place; `applicable`: every one that holds there. */
export const APPROVED_SAMPLE_LOCATION_MODES = ['at', 'applicable'] as const;

export const approvedSampleQuerySchema = z.strictObject({
  status: z.enum(APPROVED_SAMPLE_STATUSES).default('current'),
  systemCode: z.enum(SAMPLE_SYSTEM_CODES).optional(),
  categoryCode: z.string().max(100).optional(),
  responsibleOrganisationId: z.uuid().optional(),
  locationNodeId: z.uuid().optional(),
  locationMode: z.enum(APPROVED_SAMPLE_LOCATION_MODES).default('applicable'),
  /** Part of the reference, the material's name, its maker or its model. */
  q: z.string().trim().min(2).max(100).optional(),
  /** The last reference of the page before. */
  after: z.string().max(100).optional(),
});
export type ApprovedSampleQuery = z.infer<typeof approvedSampleQuerySchema>;

export const approvedSamplePageSchema = z.object({
  data: z.array(approvedSampleSchema),
  /** What to pass as `after` for the next page. */
  next: z.string().nullable(),
});
export type ApprovedSamplePage = z.infer<typeof approvedSamplePageSchema>;

export const withdrawApprovedSampleRequestSchema = z.strictObject({
  reason: moneyFreeText(z.string().trim().min(10).max(MAX_WITHDRAWN_REASON)),
});
export type WithdrawApprovedSampleRequest = z.infer<typeof withdrawApprovedSampleRequestSchema>;

export const approvedSampleAreasRequestSchema = z
  .strictObject({
    appliesProjectWide: z.boolean(),
    locationNodeIds: z.array(z.uuid()).max(MAX_SAMPLE_LOCATIONS),
  })
  .refine((areas) => areas.appliesProjectWide !== areas.locationNodeIds.length > 0, {
    error: 'Either the whole project or at least one place.',
    path: ['locationNodeIds'],
  });
export type ApprovedSampleAreasRequest = z.infer<typeof approvedSampleAreasRequestSchema>;

const tags = ['approved-samples'];
const LIST = '/v1/projects/{projectId}/approved-samples';
const ITEM = `${LIST}/{approvedSampleId}`;
const forbidden = problem('The caller may not do this');
const hidden = problem('No such approved sample');
const detail = (description: string) => ({ description, schema: approvedSampleDetailSchema });
const changed = {
  400: problem('Invalid request'),
  403: forbidden,
  404: hidden,
  409: problem('Changed by someone else'),
  422: problem('APPROVED_SAMPLE_NOT_CURRENT, MONEY_IN_TEXT or REFERENCE_INVALID'),
  428: problem('`If-Match` is missing'),
};

export const approvedSampleChoicesSchema = z.object({
  /** Every company on the project: any of them can hold a sample. */
  companies: z.array(nameSchema.extend({ id: z.uuid() })),
  /** The places of the project, each before what lies under it. */
  locations: z.array(
    nameSchema.extend({ id: z.uuid(), code: z.string(), depth: z.number().int() }),
  ),
  /** The project holds more places than are listed. */
  truncated: z.boolean(),
});
export type ApprovedSampleChoices = z.infer<typeof approvedSampleChoicesSchema>;

export const getApprovedSampleChoicesRoute = defineRoute({
  operationId: 'getApprovedSampleChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/approved-sample-choices',
  summary: 'What the register’s filters and forms offer to choose from',
  tags,
  responses: {
    200: { description: 'The companies and places', schema: approvedSampleChoicesSchema },
    403: forbidden,
  },
});

export const listApprovedSamplesRoute = defineRoute({
  operationId: 'listApprovedSamples',
  method: 'get',
  path: LIST,
  summary: 'The approved samples of the project, by reference',
  tags,
  responses: {
    200: { description: 'One page', schema: approvedSamplePageSchema },
    400: problem('Invalid request'),
    403: forbidden,
    422: problem('REFERENCE_INVALID for a place that is not of this project'),
  },
});

export const getApprovedSampleRoute = defineRoute({
  operationId: 'getApprovedSample',
  method: 'get',
  path: ITEM,
  summary: 'One approved sample with its versions. The `ETag` is the row version.',
  tags,
  responses: { 200: detail('The approved sample'), 403: forbidden, 404: hidden },
});

export const withdrawApprovedSampleRoute = defineRoute({
  operationId: 'withdrawApprovedSample',
  method: 'post',
  path: `${ITEM}/withdrawal`,
  summary: 'Withdraw an approval, with the reason. Needs `If-Match`.',
  tags,
  responses: { 200: detail('The withdrawn sample'), ...changed },
});

export const saveApprovedSampleAreasRoute = defineRoute({
  operationId: 'saveApprovedSampleAreas',
  method: 'put',
  path: `${ITEM}/areas`,
  summary: 'Where the approved sample applies. Needs `If-Match`.',
  tags,
  responses: { 200: detail('The approved sample'), ...changed },
});

export const APPROVED_SAMPLE_ROUTES = [
  getApprovedSampleChoicesRoute,
  listApprovedSamplesRoute,
  getApprovedSampleRoute,
  withdrawApprovedSampleRoute,
  saveApprovedSampleAreasRoute,
] as const;
