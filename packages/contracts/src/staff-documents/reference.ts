import { moneyFreeText } from '../money-guard/zod.js';
import { z } from 'zod';
import { CODE_PATTERN } from './codes.js';
import {
  ALERT_AUDIENCES,
  DOCUMENT_DOMAINS,
  EMIRATE_PROFILES,
  LEGAL_BASES,
  REGIMES,
  ROW_ORIGINS,
  SENSITIVITIES,
  SEVERITIES,
  STAFF_TIERS,
  STATUS_CATEGORIES,
  SUBJECT_KINDS,
} from './vocabulary.js';

// Kept beside the module, like the numbering contract, until module contracts move to `@pm/contracts`.

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export const staffDocumentIdParamSchema = z.uuid();

const text = (max: number) =>
  moneyFreeText(z.string().trim().min(1).max(max)).refine(
    (value) => !/\p{Cc}/u.test(value),
    'Control characters are not allowed.',
  );

/** Only a tenant may not claim law: only the seeded catalogue states it. */
const TENANT_BASES = ['practice', 'unverified'] as const;

const paging = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(300).optional(),
};

const offsets = z
  .array(z.int().min(1).max(365))
  .max(8)
  .refine((values) => new Set(values).size === values.length, 'Each number of days once.');
const audience = z.array(z.enum(ALERT_AUDIENCES)).min(1).max(ALERT_AUDIENCES.length);

const pageSchema = z.object({ limit: z.int(), nextCursor: z.string().nullable() });

// ---- document types ----

export const listDocumentTypesQuerySchema = z.strictObject({
  ...paging,
  subjectKind: z.enum(SUBJECT_KINDS).optional(),
  domain: z.enum(DOCUMENT_DOMAINS).optional(),
  active: z.enum(['true', 'false']).optional(),
});
export type ListDocumentTypesQuery = z.infer<typeof listDocumentTypesQuerySchema>;

/** Domains whose documents say who a person is or how they are: always S3 (design section 2.3). */
const SENSITIVE_DOMAINS: ReadonlySet<string> = new Set([
  'identity',
  'immigration',
  'employment',
  'insurance',
  'medical',
  'licence',
]);

export const createDocumentTypeSchema = z
  .strictObject({
    code: z.string().regex(CODE_PATTERN),
    nameEn: text(200),
    nameAr: text(200),
    subjectKind: z.enum(SUBJECT_KINDS),
    domain: z.enum(DOCUMENT_DOMAINS),
    statusCategory: z.enum(STATUS_CATEGORIES),
    sensitivity: z.enum(SENSITIVITIES),
    health: z.boolean(),
    hasNumber: z.boolean(),
    numberRequired: z.boolean(),
    hasExpiry: z.boolean(),
    defaultAlertOffsetsDays: offsets,
    alertAudience: audience,
    emirateProfile: z.enum(EMIRATE_PROFILES),
    legalBasis: z.enum(TENANT_BASES),
  })
  .superRefine((type, context) => {
    const refuse = (path: string, message: string) => {
      context.addIssue({ code: 'custom', path: [path], message });
    };
    if ((type.subjectKind === 'company') !== (type.domain === 'company')) {
      refuse('domain', 'A company document, and only that, is in the company domain.');
    }
    if (type.health && type.subjectKind !== 'person') {
      refuse('health', 'Only a person document holds health data.');
    }
    if (type.numberRequired && !type.hasNumber) {
      refuse('numberRequired', 'A required number needs hasNumber.');
    }
    if ((type.health || SENSITIVE_DOMAINS.has(type.domain)) && type.sensitivity !== 'S3') {
      refuse('sensitivity', 'Identity, employment, medical and licence documents are S3.');
    }
  });
export type CreateDocumentType = z.infer<typeof createDocumentTypeSchema>;

/** Accepted so that the answer is `DOCUMENT_TYPE_LOCKED`, not "unknown field". */
const LOCKED_TYPE_FIELDS = [
  'code',
  'domain',
  'statusCategory',
  'sensitivity',
  'health',
  'subjectKind',
] as const;
export const lockedFieldsIn = (patch: Readonly<Record<string, unknown>>): string[] =>
  LOCKED_TYPE_FIELDS.filter((field) => patch[field] !== undefined);

export const patchDocumentTypeSchema = z
  .strictObject({
    nameEn: text(200).optional(),
    nameAr: text(200).optional(),
    defaultAlertOffsetsDays: offsets.optional(),
    alertAudience: audience.optional(),
    active: z.boolean().optional(),
    code: z.unknown().optional(),
    domain: z.unknown().optional(),
    statusCategory: z.unknown().optional(),
    sensitivity: z.unknown().optional(),
    health: z.unknown().optional(),
    subjectKind: z.unknown().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field.');
export type PatchDocumentType = z.infer<typeof patchDocumentTypeSchema>;

export const documentTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
  origin: z.enum(ROW_ORIGINS),
  subjectKind: z.enum(SUBJECT_KINDS),
  domain: z.enum(DOCUMENT_DOMAINS),
  statusCategory: z.enum(STATUS_CATEGORIES),
  sensitivity: z.enum(SENSITIVITIES),
  health: z.boolean(),
  hasNumber: z.boolean(),
  numberRequired: z.boolean(),
  hasExpiry: z.boolean(),
  expirySource: z.string(),
  externalOwner: z.string().nullable(),
  defaultAlertOffsetsDays: z.array(z.int()),
  alertAudience: z.array(z.string()),
  emirateProfile: z.enum(EMIRATE_PROFILES),
  legalBasis: z.enum(LEGAL_BASES),
  sourceRef: z.string().nullable(),
  active: z.boolean(),
  rowVersion: z.int(),
});
export type DocumentTypeResponse = z.infer<typeof documentTypeSchema>;
export const documentTypeListSchema = z.object({
  data: z.array(documentTypeSchema),
  page: pageSchema,
});
export type DocumentTypeListResponse = z.infer<typeof documentTypeListSchema>;

// ---- staff roles ----

export const listStaffRolesQuerySchema = z.strictObject(paging);
export type ListStaffRolesQuery = z.infer<typeof listStaffRolesQuerySchema>;

export const staffRoleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
  origin: z.enum(ROW_ORIGINS),
  departmentCode: z.string(),
  tier: z.enum(STAFF_TIERS),
  partyTypes: z.array(z.string()),
  sortOrder: z.int(),
});
export type StaffRoleResponse = z.infer<typeof staffRoleSchema>;
export const staffRoleListSchema = z.object({ data: z.array(staffRoleSchema), page: pageSchema });
export type StaffRoleListResponse = z.infer<typeof staffRoleListSchema>;

// ---- requirements ----

export const listRequirementsQuerySchema = z.strictObject(paging);
export type ListRequirementsQuery = z.infer<typeof listRequirementsQuerySchema>;

export const createRequirementSchema = z.strictObject({
  /** Null: the baseline that applies to everyone (or a company document). */
  staffRoleId: z.uuid().nullable(),
  documentTypeId: z.uuid(),
  severity: z.enum(SEVERITIES),
  basis: z.enum(TENANT_BASES).default('practice'),
  emirateProfile: z.enum(EMIRATE_PROFILES),
  appliesToRegime: z.enum(REGIMES),
  note: text(500).optional(),
});
export type CreateRequirement = z.infer<typeof createRequirementSchema>;

export const patchRequirementSchema = z
  .strictObject({
    severity: z.enum(SEVERITIES).optional(),
    emirateProfile: z.enum(EMIRATE_PROFILES).optional(),
    appliesToRegime: z.enum(REGIMES).optional(),
    active: z.boolean().optional(),
    note: text(500).nullable().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field.');
export type PatchRequirement = z.infer<typeof patchRequirementSchema>;

export const requirementSchema = z.object({
  id: z.uuid(),
  staffRoleId: z.uuid().nullable(),
  documentTypeId: z.uuid(),
  origin: z.enum(ROW_ORIGINS),
  severity: z.enum(SEVERITIES),
  basis: z.enum(LEGAL_BASES),
  emirateProfile: z.enum(EMIRATE_PROFILES),
  appliesToRegime: z.enum(REGIMES),
  active: z.boolean(),
  sourceRef: z.string().nullable(),
  note: z.string().nullable(),
  rowVersion: z.int(),
});
export type RequirementResponse = z.infer<typeof requirementSchema>;
export const requirementListSchema = z.object({
  data: z.array(requirementSchema),
  page: pageSchema,
});
export type RequirementListResponse = z.infer<typeof requirementListSchema>;

/** The answer to a matrix write. `reevaluation` is present when statuses have to be recomputed. */
export const requirementWriteSchema = requirementSchema.extend({
  reevaluation: z.object({ state: z.literal('pending') }).optional(),
});
export type RequirementWriteResponse = z.infer<typeof requirementWriteSchema>;

// ---- tenant settings ----

export const putSettingsSchema = z.strictObject({
  defaultAlertOffsetsDays: offsets.min(1),
  expiredRepeatDays: z.int().min(1).max(90),
  statusStaleAfterHours: z.int().min(1).max(168),
});
export type PutSettings = z.infer<typeof putSettingsSchema>;

export const settingsSchema = z.object({
  defaultAlertOffsetsDays: z.array(z.int()),
  expiredRepeatDays: z.int(),
  statusStaleAfterHours: z.int(),
  rowVersion: z.int(),
});
export type SettingsResponse = z.infer<typeof settingsSchema>;
