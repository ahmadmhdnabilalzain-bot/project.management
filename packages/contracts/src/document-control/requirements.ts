/**
 * What a system must meet and which makers are accepted
 * (docs/design/specified-against-submitted.md section 2). The shapes of a clause and of the
 * maker list are those `@pm/spec-compare` compares against.
 */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { disciplineCodeSchema } from './submittals.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';

export const REQUIREMENT_BASES = [
  'initial',
  'addendum',
  'variation',
  'accepted_equal',
  'correction',
] as const;

export const CERTIFICATE_KINDS = ['civil_defence', 'municipality_product', 'other'] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];

export const MAX_REQUIREMENT_CLAUSES = 200;
export const MAX_REQUIREMENT_MAKERS = 100;
export const MAX_REQUIREMENT_CERTIFICATES = 20;
export const MAX_REQUIREMENT_FILE = 500_000;

const short = (max: number) => moneyFreeText(z.string().trim().min(1).max(max));

export const systemCodeSchema = moneyFreeText(
  z
    .string()
    .trim()
    .max(32)
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
      'Letters, digits, dot, dash and underscore, at most 32.',
    ),
).transform((code) => code.toUpperCase());

/** A value as a person writes it: the comparison takes JavaScript numbers (design 2.5). */
const value = z.number().refine((n) => Number.isFinite(n) && Number(n.toPrecision(15)) === n, {
  error: 'At most 15 significant digits.',
});

const localised = z.strictObject({ en: short(1000), ar: short(1000) });

const clause = {
  clause: short(32),
  text: localised,
  mandatory: z.boolean(),
};
const unit = short(24);
const terms = z.array(short(120)).min(1).max(30);

export const requirementClauseSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ ...clause, kind: z.literal('at_least'), value, unit }),
    z.strictObject({ ...clause, kind: z.literal('at_most'), value, unit }),
    z.strictObject({ ...clause, kind: z.literal('equal'), value, unit }),
    z.strictObject({ ...clause, kind: z.literal('between'), min: value, max: value, unit }),
    z.strictObject({ ...clause, kind: z.literal('one_of'), options: terms }),
    z.strictObject({ ...clause, kind: z.literal('yes_no'), expected: z.boolean() }),
    z.strictObject({
      ...clause,
      kind: z.literal('standard'),
      standards: terms,
      match: z.enum(['all', 'any']),
    }),
    z.strictObject({ ...clause, kind: z.literal('judged') }),
  ])
  .refine((row) => row.kind !== 'between' || row.min <= row.max, {
    error: 'The range is upside down.',
    path: ['max'],
  });
export type RequirementClause = z.infer<typeof requirementClauseSchema>;

export const requirementMakerSchema = z.strictObject({
  name: short(120),
  origin: short(80).nullable().default(null),
  note: short(300).nullable().default(null),
});
export type RequirementMaker = z.infer<typeof requirementMakerSchema>;

export const requirementCertificateSchema = z.strictObject({
  kind: z.enum(CERTIFICATE_KINDS),
  label: z.strictObject({ en: short(200), ar: short(200) }),
});
export type RequirementCertificate = z.infer<typeof requirementCertificateSchema>;

/** One maker is one line, however it is typed. */
export const makerKey = (name: string): string => name.trim().replaceAll(/\s+/g, ' ').toUpperCase();

const once = <T>(key: (row: T) => string, message: string) => ({
  check: (rows: readonly T[]) => new Set(rows.map(key)).size === rows.length,
  params: { error: message },
});
const onceClause = once<RequirementClause>((row) => row.clause, 'A clause number is there twice.');
const onceMaker = once<RequirementMaker>((row) => makerKey(row.name), 'A maker is there twice.');

/** What a draft holds and an issued revision states. */
export const requirementBodySchema = z.strictObject({
  orEqual: z.boolean(),
  clauses: z
    .array(requirementClauseSchema)
    .max(MAX_REQUIREMENT_CLAUSES)
    .refine(onceClause.check, onceClause.params),
  makers: z
    .array(requirementMakerSchema)
    .max(MAX_REQUIREMENT_MAKERS)
    .refine(onceMaker.check, onceMaker.params),
  certificates: z.array(requirementCertificateSchema).max(MAX_REQUIREMENT_CERTIFICATES),
});
export type RequirementBody = z.infer<typeof requirementBodySchema>;

const header = {
  nameEn: short(200),
  nameAr: short(200),
  disciplineCode: disciplineCodeSchema,
  specSectionId: z.uuid(),
};

export const saveRequirementDraftSchema = z.strictObject({
  ...header,
  body: requirementBodySchema,
});
export type SaveRequirementDraft = z.infer<typeof saveRequirementDraftSchema>;

export const requirementDraftSchema = z.object({
  systemCode: z.string(),
  ...header,
  body: requirementBodySchema,
  rowVersion: z.number().int(),
});
export type RequirementDraft = z.infer<typeof requirementDraftSchema>;

/**
 * Two CSV files keyed by `system_code`. A system of the files must have a draft: the files replace
 * its clauses and, when the makers file is there, its makers.
 */
export const importRequirementsSchema = z.strictObject({
  clausesCsv: z.string().min(1).max(MAX_REQUIREMENT_FILE),
  makersCsv: z.string().min(1).max(MAX_REQUIREMENT_FILE).optional(),
});
export type ImportRequirements = z.infer<typeof importRequirementsSchema>;

export const requirementImportSchema = z.object({
  systems: z.array(
    z.object({ systemCode: z.string(), clauses: z.number().int(), makers: z.number().int() }),
  ),
  ignoredColumns: z.array(z.string()),
});
export type RequirementImport = z.infer<typeof requirementImportSchema>;

/** The first issue needs no reason. A later one is a correction and says why. */
export const issueRequirementSchema = z.strictObject({
  reason: short(500).optional(),
  /** The accepted equal that is the reason for the change, by its record. */
  acceptedEqualId: z.uuid().optional(),
});
export type IssueRequirement = z.infer<typeof issueRequirementSchema>;

export const requirementSystemSchema = z.object({
  id: z.uuid(),
  systemCode: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
  disciplineCode: z.string(),
  specSectionId: z.uuid(),
  latestRevisionNo: z.number().int(),
  issuedAt: z.iso.datetime({ offset: true }),
});
export type RequirementSystem = z.infer<typeof requirementSystemSchema>;

export const requirementSystemsSchema = z.object({ data: z.array(requirementSystemSchema) });
export type RequirementSystems = z.infer<typeof requirementSystemsSchema>;

const changes = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
  changed: z.array(z.string()),
});

export const requirementRevisionSchema = z.object({
  systemId: z.uuid(),
  systemCode: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
  revisionId: z.uuid(),
  revisionNo: z.number().int(),
  basis: z.enum(REQUIREMENT_BASES),
  /** The record the basis names; null for the first issue and a correction. */
  basisRecordId: z.uuid().nullable(),
  reason: z.string().nullable(),
  issuedAt: z.iso.datetime({ offset: true }),
  contentSha256: z.string(),
  body: requirementBodySchema,
  /** Against the earlier revision; `null` for the first. Clauses by number, makers by name. */
  difference: z
    .object({
      clauses: changes,
      makers: changes,
      certificates: z.boolean(),
      orEqual: z.boolean(),
    })
    .nullable(),
});
export type RequirementRevision = z.infer<typeof requirementRevisionSchema>;

export const acceptedEqualsSchema = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      maker: z.string(),
      model: z.string().nullable(),
      /** Null for a company that may not read the submittal it was accepted on. */
      submittalRevisionId: z.uuid().nullable(),
      acceptedAt: z.iso.datetime({ offset: true }),
    }),
  ),
});
export type AcceptedEquals = z.infer<typeof acceptedEqualsSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const refused = { 403: problem('Not allowed'), 404: problem('Nothing there for the caller') };
const base = '/v1/projects/{projectId}';
const draft = `${base}/requirement-drafts/{systemCode}`;
const tags = ['requirements'];

export const readRequirementDraftRoute = defineRoute({
  operationId: 'readRequirementDraft',
  method: 'get',
  path: draft,
  summary: 'The open draft of one system of the caller’s company.',
  tags,
  responses: { 200: { description: 'The draft', schema: requirementDraftSchema }, ...refused },
});

export const saveRequirementDraftRoute = defineRoute({
  operationId: 'saveRequirementDraft',
  method: 'put',
  path: draft,
  summary: 'Start or replace the draft of one system.',
  tags,
  responses: {
    200: { description: 'The saved draft', schema: requirementDraftSchema },
    400: problem('Invalid draft'),
    409: problem('The draft has changed since it was read'),
    422: problem('REFERENCE_INVALID or MONEY_IN_TEXT'),
    428: problem('If-Match is required to replace a draft'),
    ...refused,
  },
});

export const importRequirementsRoute = defineRoute({
  operationId: 'importRequirements',
  method: 'post',
  path: `${base}/requirement-drafts/import`,
  summary: 'Fill drafts from CSV files of clauses and makers, all or nothing.',
  tags,
  responses: {
    200: { description: 'What was read', schema: requirementImportSchema },
    400: problem('A line of a file is wrong'),
    422: problem('MONEY_IN_TEXT'),
    ...refused,
  },
});

export const issueRequirementRoute = defineRoute({
  operationId: 'issueRequirement',
  method: 'post',
  path: `${draft}/issue`,
  summary: 'Publish the draft as the next revision of the system. It never changes afterwards.',
  tags,
  responses: {
    201: { description: 'The issued revision', schema: requirementRevisionSchema },
    422: problem('REQUIREMENT_INCOMPLETE, REQUIREMENT_SYSTEM_TAKEN or MONEY_IN_TEXT'),
    ...refused,
  },
});

export const listRequirementSystemsRoute = defineRoute({
  operationId: 'listRequirementSystems',
  method: 'get',
  path: `${base}/requirement-systems`,
  summary: 'The systems whose requirements are issued.',
  tags,
  responses: { 200: { description: 'The systems', schema: requirementSystemsSchema }, ...refused },
});

export const listAcceptedEqualsRoute = defineRoute({
  operationId: 'listAcceptedEquals',
  method: 'get',
  path: `${base}/requirement-systems/{systemId}/accepted-equals`,
  summary: 'The equals that consultants accepted for a system.',
  tags,
  responses: {
    200: { description: 'The accepted equals, newest first', schema: acceptedEqualsSchema },
    ...refused,
  },
});

export const readRequirementRevisionRoute = defineRoute({
  operationId: 'readRequirementRevision',
  method: 'get',
  path: `${base}/requirement-systems/{systemId}/revisions/{revisionNo}`,
  summary: 'One issued revision and what changed against the earlier one.',
  tags,
  responses: {
    200: { description: 'The revision', schema: requirementRevisionSchema },
    ...refused,
  },
});
