import { z } from 'zod';

/**
 * The value of an `authority.requirement.<slug>` rule entry (authority design §2.3), carried as
 * `value.type = "parameters"`. `schema` is the version of this shape, so a later change can be
 * read next to older packs.
 */

export const REQUIREMENT_SCHEMA_VERSION = 1;
/** Version 2 adds the source, its mark, deadlines, silence and more project attributes. */
export const REQUIREMENT_SCHEMA_VERSION_2 = 2;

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

/** What a building is used for, where a rule turns on it. */
export const BUILDING_USES = [
  'dwelling',
  'office',
  'retail',
  'hotel',
  'education',
  'religious',
  'health',
  'food',
  'industrial',
  'warehouse',
  'labour_housing',
  'mixed',
  'other',
] as const;

/** The municipality or zone authority below the emirate that permits the plot. */
export const AUTHORITY_AREAS = [
  'dubai_municipality',
  'dda',
  'trakhees',
  'dmcc',
  'difc',
  'dubai_south',
  'abu_dhabi_city',
  'al_ain',
  'al_dhafra',
  'kezad',
  'sharjah_city',
  'sharjah_other_municipality',
  'hamriyah_free_zone',
  'ajman',
  'uaq_city',
  'falaj_al_mualla',
  'fujairah_city',
  'dibba_al_fujairah',
  'fujairah_free_zone',
  'ras_al_khaimah',
  'rakez',
] as const;

/** Attributes that only a version 2 entry may read. */
const VERSION_2_ATTRIBUTES: ReadonlySet<string> = new Set([
  'floorAreaM2',
  'peakHourTrips',
  'buildingUse',
  'authorityArea',
]);

/** Project attributes a predicate may read (design §13.4), all set by the host. */
export const PROJECT_ATTRIBUTES = [
  'projectType',
  'buildingClass',
  'storeysAboveGround',
  'basementLevels',
  'heightMetres',
  'inMasterCommunity',
  'floorAreaM2',
  'peakHourTrips',
  'buildingUse',
  'authorityArea',
] as const;
export type ProjectAttributeName = (typeof PROJECT_ATTRIBUTES)[number];

/**
 * The values each attribute can hold (design §13.4). A predicate that compares another type would
 * never hold, so the item would silently not apply: a pack with one is refused when it loads.
 */
const ATTRIBUTE_VALUES: Readonly<Record<ProjectAttributeName, z.ZodType>> = {
  projectType: z.enum(['residential', 'commercial', 'industrial', 'mixed']),
  buildingClass: z.enum(['villa', 'non_villa']),
  storeysAboveGround: z.number(),
  basementLevels: z.number(),
  heightMetres: z.number(),
  inMasterCommunity: z.boolean(),
  floorAreaM2: z.number(),
  peakHourTrips: z.number(),
  buildingUse: z.enum(BUILDING_USES),
  authorityArea: z.enum(AUTHORITY_AREAS),
};
/**
 * What a host may say about a project: every fact the rules ask about, each one optional. `null`
 * is "not answered", and an unknown fact or a value of another type is refused.
 */
export const projectAttributesSchema = z.strictObject(
  Object.fromEntries(
    PROJECT_ATTRIBUTES.map((name) => [name, ATTRIBUTE_VALUES[name].nullable().optional()]),
  ),
);
const NUMERIC_ATTRIBUTES: ReadonlySet<ProjectAttributeName> = new Set([
  'storeysAboveGround',
  'basementLevels',
  'heightMetres',
  'floorAreaM2',
  'peakHourTrips',
]);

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

/** Whether the operator and every compared value fit the type of the attribute. */
function fitsAttribute(predicate: Predicate): boolean {
  if ('gte' in predicate || 'lte' in predicate) return NUMERIC_ATTRIBUTES.has(predicate.attr);
  const values = 'eq' in predicate ? [predicate.eq] : predicate.in;
  return values.every((value) => ATTRIBUTE_VALUES[predicate.attr].safeParse(value).success);
}

const slugSchema = z.string().regex(/^[a-z][a-z0-9_]*$/u);

const commonShape = {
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
};

export const RULE_MARKS = ['official_source_named', 'unverified'] as const;
export type RuleMark = (typeof RULE_MARKS)[number];

/** `AUH-BLD-002`: an entry of the reference in `docs/product/source/regulations/`. */
export const referenceIdSchema = z.string().regex(/^[A-Z]{2,4}(-[A-Z0-9]+)*-\d{3}$/u);

/** Where the fact comes from. The link is the `url` of the pack source the rule cites. */
export const basisSchema = z.strictObject({
  references: z.array(referenceIdSchema).min(1),
  instrument: z.string().min(1),
  article: z.string().min(1).nullable(),
});

export const DEADLINE_UNITS = [
  'hours',
  'calendar_days',
  'working_days',
  'months',
  'years',
] as const;
export const DEADLINE_EVENTS = [
  'application_submitted',
  'resubmission',
  'permit_issued',
  'approval_issued',
  'work_start',
  'work_stopped',
  'expiry',
  'planned_completion',
  'completion_certificate',
  'decision',
  'incident',
  'death',
] as const;

export const deadlineSchema = z
  .strictObject({
    amount: z.number().int().positive(),
    unit: z.enum(DEADLINE_UNITS),
    direction: z.enum(['before', 'after']),
    from: z.enum(DEADLINE_EVENTS),
    /** `authority`: the time it takes to answer. `applicant`: a time the project must keep. */
    by: z.enum(['authority', 'applicant']),
    /** The source says only "days": counted as calendar days, the safer reading. */
    dayTypeStated: z.literal(false).optional(),
  })
  .refine((deadline) => deadline.dayTypeStated !== false || deadline.unit === 'calendar_days', {
    error: 'a day type is only unstated for calendar days',
    path: ['dayTypeStated'],
  });
export type Deadline = z.infer<typeof deadlineSchema>;

const version1Schema = z.strictObject({
  schema: z.literal(REQUIREMENT_SCHEMA_VERSION),
  /** `ar` stays null until a person reviews the wording. Nothing is machine translated. */
  title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1).nullable() }),
  ...commonShape,
});

const version2Schema = z.strictObject({
  schema: z.literal(REQUIREMENT_SCHEMA_VERSION_2),
  title: z.strictObject({ en: z.string().min(1), ar: z.string().min(1) }),
  ...commonShape,
  /** True while no native reader has checked the Arabic title. */
  arDraft: z.boolean(),
  mark: z.enum(RULE_MARKS),
  basis: basisSchema,
  /** What it means when the authority does not answer in time. `null`: the source does not say. */
  silence: z.enum(['approval', 'refusal']).nullable(),
  deadlines: z.array(deadlineSchema),
  renewal: z
    .strictObject({
      maxTimes: z.number().int().positive().nullable(),
      applyDaysBeforeExpiry: z.number().int().positive().nullable(),
    })
    .nullable(),
  /** False: the source does not say who obtains it, and the default is our proposal. */
  obtainedByStated: z.boolean(),
  /** What the source leaves open or contradicts. A value in dispute is asked here, not seeded. */
  openQuestions: z.array(z.string().min(1)),
});

export const requirementEntrySchema = z
  .discriminatedUnion('schema', [version1Schema, version2Schema])
  .superRefine((entry, context) => {
    const issue = (message: string, path: string[]): void => {
      context.addIssue({ code: 'custom', message, path });
    };
    for (const [index, predicate] of entry.appliesWhen.entries()) {
      if (entry.schema === REQUIREMENT_SCHEMA_VERSION && VERSION_2_ATTRIBUTES.has(predicate.attr)) {
        issue(`"${predicate.attr}" needs a version 2 entry`, ['appliesWhen', String(index)]);
      }
      if (!fitsAttribute(predicate)) {
        issue(`the operator or value does not fit the attribute "${predicate.attr}"`, [
          'appliesWhen',
          String(index),
        ]);
      }
    }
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
export type RequirementEntryV1 = z.infer<typeof version1Schema>;
export type RequirementEntryV2 = z.infer<typeof version2Schema>;
