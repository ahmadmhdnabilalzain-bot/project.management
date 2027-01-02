/**
 * Material samples (`docs/design/material-samples.md`, M16). A sample is a submittal of kind
 * `material_sample`: title, discipline, package, section and files are the submittal's; what only a
 * sample has is here. No money field, ever.
 */
import { z } from 'zod';
import { createSubmittalRequestSchema } from '../document-control/submittals.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { typedLine } from '../typed-line.js';

export const SAMPLE_SYSTEM_CODES = [
  'architectural_finishes',
  'plumbing_sanitary',
  'electrical_lighting',
  'hvac',
  'fire_and_life_safety',
  'facade',
  'external_works',
  'other',
] as const;
export type SampleSystemCode = (typeof SAMPLE_SYSTEM_CODES)[number];

export const SAMPLE_KINDS = ['physical_sample', 'mock_up', 'finish_board'] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

export const MAX_SAMPLE_LOCATIONS = 100;
export const MAX_SAMPLE_LOG_ENTRIES = 200;

const line = (max: number) => moneyFreeText(typedLine(max));

/** Everything a sample adds to its submittal. Saved as a whole, so nothing is half changed. */
const sampleFields = z
  .strictObject({
    /** A code of the tenant's material categories. */
    categoryCode: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    systemCode: z.enum(SAMPLE_SYSTEM_CODES),
    sampleKind: z.enum(SAMPLE_KINDS),
    /** The company that answers for the material: the sender, or a subcontractor it enters for. */
    responsibleOrganisationId: z.uuid(),
    materialNameEn: line(200).nullable().default(null),
    materialNameAr: line(200).nullable().default(null),
    manufacturer: line(200),
    model: line(200),
    colourFinish: line(120).nullable().default(null),
    supplierName: line(200).nullable().default(null),
    countryOfOrigin: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable()
      .default(null),
    /** The code of a bill of quantities item, never its quantity or rate. */
    boqItemRef: line(60).nullable().default(null),
    testCertificateExpected: z.boolean().default(false),
    /** The sender says no photo shows a price. Needed to submit. */
    photosPriceFreeConfirmed: z.boolean().default(false),
    relatedMasSubmittalId: z.uuid().nullable().default(null),
    /** The approved sample this one takes the place of, by its submittal. */
    replacesSubmittalId: z.uuid().nullable().default(null),
    appliesProjectWide: z.boolean().default(false),
    usageLocationNodeIds: z.array(z.uuid()).max(MAX_SAMPLE_LOCATIONS).default([]),
  })
  .refine((sample) => sample.materialNameEn !== null || sample.materialNameAr !== null, {
    error: 'A material name in English or Arabic is required.',
    path: ['materialNameEn'],
  });

export const materialSampleFieldsSchema = sampleFields;
export type MaterialSampleFields = z.infer<typeof materialSampleFieldsSchema>;
export type MaterialSampleFieldsInput = z.input<typeof materialSampleFieldsSchema>;

export const createMaterialSampleRequestSchema = z.strictObject({
  submittal: createSubmittalRequestSchema.refine((body) => body.kind === 'material_sample', {
    error: 'The kind of a material sample is material_sample.',
    path: ['kind'],
  }),
  sample: materialSampleFieldsSchema,
});
export type CreateMaterialSampleRequest = z.infer<typeof createMaterialSampleRequestSchema>;

/** Where the physical sample was handed in, before any approval. */
export const sampleLogEntryRequestSchema = z.strictObject({
  description: line(500),
  receivedOn: z.iso.date(),
  location: line(200),
});
export type SampleLogEntryRequest = z.infer<typeof sampleLogEntryRequestSchema>;

export const sampleLogEntrySchema = z.object({
  id: z.uuid(),
  description: z.string(),
  receivedOn: z.iso.date(),
  location: z.string(),
  recordedAt: z.iso.datetime(),
});
export type SampleLogEntry = z.infer<typeof sampleLogEntrySchema>;

const nameSchema = z.object({ nameEn: z.string(), nameAr: z.string().nullable() });
const placeSchema = nameSchema.extend({ id: z.uuid(), code: z.string() });

/** What the caller may do with the sample as it stands. */
export const SAMPLE_ACTIONS = ['edit', 'log'] as const;

export const materialSampleSchema = z.object({
  submittalId: z.uuid(),
  /** The latest revision the caller's company may read. */
  revisionId: z.uuid(),
  revisionNo: z.number().int(),
  /** `If-Match` of a change: the submittal's version. */
  rowVersion: z.number().int(),
  sample: z.object({
    categoryCode: z.string(),
    systemCode: z.enum(SAMPLE_SYSTEM_CODES),
    sampleKind: z.enum(SAMPLE_KINDS),
    responsibleOrganisationId: z.uuid(),
    materialNameEn: z.string().nullable(),
    materialNameAr: z.string().nullable(),
    manufacturer: z.string(),
    model: z.string(),
    colourFinish: z.string().nullable(),
    supplierName: z.string().nullable(),
    countryOfOrigin: z.string().nullable(),
    boqItemRef: z.string().nullable(),
    testCertificateExpected: z.boolean(),
    photosPriceFreeConfirmed: z.boolean(),
    relatedMasSubmittalId: z.uuid().nullable(),
    replacesSubmittalId: z.uuid().nullable(),
    appliesProjectWide: z.boolean(),
    usageLocationNodeIds: z.array(z.uuid()),
  }),
  /** The company and the places the details name, so that every reader can read them. */
  names: z.object({
    responsibleOrganisation: nameSchema,
    usageLocations: z.array(placeSchema),
    /** The reference of the approved sample this one is to replace. */
    replaces: z.string().nullable(),
  }),
  actions: z.array(z.enum(SAMPLE_ACTIONS)),
  /** Oldest first. */
  log: z.array(sampleLogEntrySchema),
});
export type MaterialSample = z.infer<typeof materialSampleSchema>;

export const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const forbidden = problem('The caller may not do this');
const hidden = problem('No such sample, or the caller may not see it');
const sample = (description: string) => ({ description, schema: materialSampleSchema });

const tags = ['material-samples'];
const ITEM = '/v1/projects/{projectId}/material-samples/{submittalId}';

export const createMaterialSampleRoute = defineRoute({
  operationId: 'createMaterialSample',
  method: 'post',
  path: '/v1/projects/{projectId}/material-samples',
  summary: 'Start a draft sample: its submittal and its sample details. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: sample('The draft sample'),
    400: problem('Invalid request or missing key'),
    403: forbidden,
    422: problem('A reference is not valid, or the text holds an amount'),
  },
});

export const getMaterialSampleRoute = defineRoute({
  operationId: 'getMaterialSample',
  method: 'get',
  path: ITEM,
  summary: 'What a sample adds to its submittal, with its log. The `ETag` is the row version.',
  tags,
  responses: { 200: sample('The sample'), 403: forbidden, 404: hidden },
});

export const saveMaterialSampleRoute = defineRoute({
  operationId: 'saveMaterialSample',
  method: 'put',
  path: ITEM,
  summary: 'Replace the sample details of a draft. Needs `If-Match` of the submittal.',
  tags,
  responses: {
    200: sample('The saved sample'),
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    409: problem('Changed by someone else'),
    422: problem('Not a draft, a reference is not valid, or the text holds an amount'),
    428: problem('`If-Match` is missing'),
  },
});

export const addSampleLogEntryRoute = defineRoute({
  operationId: 'addSampleLogEntry',
  method: 'post',
  path: '/v1/projects/{projectId}/submittals/{submittalId}/sample-log',
  summary: 'Record where the physical sample was handed in. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: sample('The sample with its log'),
    400: problem('Invalid request or missing key'),
    403: forbidden,
    404: hidden,
    422: problem('No sample details yet, the review has ended, or the text holds an amount'),
  },
});

export const materialSampleChoicesSchema = z.object({
  /** The caller's company, and those on the project as a record only, which it enters for. */
  organisations: z.array(nameSchema.extend({ id: z.uuid() })),
  /** The places of the project, each before what lies under it. */
  locations: z.array(placeSchema.extend({ depth: z.number().int() })),
  /** The project holds more places than are listed. */
  truncated: z.boolean(),
});
export type MaterialSampleChoices = z.infer<typeof materialSampleChoicesSchema>;

export const getMaterialSampleChoicesRoute = defineRoute({
  operationId: 'getMaterialSampleChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/material-sample-choices',
  summary: 'What the sample form offers to choose from',
  tags,
  responses: {
    200: { description: 'The companies and places', schema: materialSampleChoicesSchema },
    403: forbidden,
  },
});

export const MATERIAL_SAMPLE_ROUTES = [
  getMaterialSampleChoicesRoute,
  createMaterialSampleRoute,
  getMaterialSampleRoute,
  saveMaterialSampleRoute,
  addSampleLogEntryRoute,
] as const;
