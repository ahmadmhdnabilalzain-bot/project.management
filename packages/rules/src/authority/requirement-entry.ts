import { z } from 'zod';

/**
 * The value of an `authority.requirement.<slug>` rule entry (authority design §2.3), carried as
 * `value.type = "parameters"`. `schema` is the version of this shape, so a later change can be
 * read next to older packs.
 */

export const REQUIREMENT_SCHEMA_VERSION = 1;

export const REQUIREMENT_KINDS = [
  'approval',
  'noc',
  'permit',
  'certificate',
  'inspection',
  'record',
] as const;
export const EVIDENCE_KINDS = ['document', 'permit', 'inspection', 'soil_investigation'] as const;
/** Research stage codes: pre-design, design, before construction, construction, testing, completion. */
export const REQUIREMENT_STAGES = ['PD', 'DS', 'BC', 'CN', 'TC', 'CP'] as const;
/** The four gates are a closed list in code (design §2.5). Which entry belongs to which is pack data. */
export const STAGE_GATES = [
  'permit_application',
  'site_start',
  'completion_request',
  'handover',
] as const;
/** Gates whose command is the submission of a permit (design §2.5 "Guards"). */
export const PERMIT_SUBMIT_GATES = ['permit_application', 'completion_request'] as const;
export const REQUIREMENT_STATUSES = ['required', 'conditional', 'informational'] as const;

/** Party types that may obtain a requirement. Never an authority: authorities do not act (design §2.3). */
export const OBTAINER_PARTY_TYPES = [
  'developer',
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'supervision_consultant',
  'design_subconsultant',
  'main_contractor',
  'enabling_contractor',
  'domestic_subcontractor',
  'nominated_subcontractor',
] as const;

/** Project attributes a predicate may read (design §13.4), all set by the host. */
export const PROJECT_ATTRIBUTES = [
  'projectType',
  'buildingClass',
  'storeysAboveGround',
  'basementLevels',
  'heightMetres',
  'inMasterCommunity',
] as const;
export type ProjectAttributeName = (typeof PROJECT_ATTRIBUTES)[number];

const scalar = z.union([z.string().min(1), z.number(), z.boolean()]);
export type PredicateScalar = z.infer<typeof scalar>;

/** Exactly one operator per predicate: `eq`, `in`, `gte` or `lte`. */
export const predicateSchema = z.union([
  z.strictObject({ attr: z.enum(PROJECT_ATTRIBUTES), eq: scalar }),
  z.strictObject({ attr: z.enum(PROJECT_ATTRIBUTES), in: z.array(scalar).min(1) }),
  z.strictObject({ attr: z.enum(PROJECT_ATTRIBUTES), gte: z.number() }),
  z.strictObject({ attr: z.enum(PROJECT_ATTRIBUTES), lte: z.number() }),
]);
export type Predicate = z.infer<typeof predicateSchema>;

const slugSchema = z.string().regex(/^[a-z][a-z0-9_]*$/u);

export const requirementEntrySchema = z
  .strictObject({
    schema: z.literal(REQUIREMENT_SCHEMA_VERSION),
    /** `ar` stays null until a person reviews the wording. Nothing is machine translated. */
    title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1).nullable() }),
    kind: z.enum(REQUIREMENT_KINDS),
    evidenceKind: z.enum(EVIDENCE_KINDS),
    /** Catalogue key of design 02 (`dxb.dm`, `auh.dmt`). The demo pack uses `demo.*` only. */
    authorityKey: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/u),
    serviceKey: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/u)
      .nullable(),
    stage: z.enum(REQUIREMENT_STAGES),
    gate: z.enum(STAGE_GATES).nullable(),
    status: z.enum(REQUIREMENT_STATUSES),
    appliesWhen: z.array(predicateSchema),
    obtainedBy: z.strictObject({
      default: z.enum(OBTAINER_PARTY_TYPES),
      allowed: z.array(z.enum(OBTAINER_PARTY_TYPES)).min(1),
    }),
    referenceRequired: z.boolean(),
    validityMonths: z.number().int().positive().nullable(),
    needsAcceptance: z.boolean(),
    dependsOn: z.array(slugSchema),
    submitGuard: z.enum(PERMIT_SUBMIT_GATES).nullable(),
    /** The yes or no question put to the host for a `conditional` item. */
    question: z.string().min(1).nullable(),
    note: z.string().min(1).nullable(),
  })
  .superRefine((entry, context) => {
    const issue = (message: string, path: string[]): void => {
      context.addIssue({ code: 'custom', message, path });
    };
    if (!entry.obtainedBy.allowed.includes(entry.obtainedBy.default)) {
      issue('the default obtainer must be one of the allowed party types', [
        'obtainedBy',
        'default',
      ]);
    }
    if (new Set(entry.obtainedBy.allowed).size !== entry.obtainedBy.allowed.length) {
      issue('allowed party types must be unique', ['obtainedBy', 'allowed']);
    }
    if (new Set(entry.dependsOn).size !== entry.dependsOn.length) {
      issue('dependsOn must be unique', ['dependsOn']);
    }
    if (entry.status === 'conditional' && entry.question === null) {
      issue('a conditional entry needs the question put to the host', ['question']);
    }
    if (entry.status !== 'conditional' && entry.question !== null) {
      issue('only a conditional entry carries a question', ['question']);
    }
    if (entry.status === 'informational' && entry.gate !== null) {
      issue('an informational entry never gates, so its gate must be null', ['gate']);
    }
    if (entry.submitGuard !== null && entry.evidenceKind !== 'permit') {
      issue('submitGuard is for evidenceKind "permit" only', ['submitGuard']);
    }
  });
export type RequirementEntry = z.infer<typeof requirementEntrySchema>;
