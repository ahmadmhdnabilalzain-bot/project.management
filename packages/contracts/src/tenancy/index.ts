import { z } from 'zod';
import {
  accessModeSchema,
  authorityKindSchema,
  checkPartyAppointment,
  PARTY_TYPE_CATALOGUE,
  partyClassSchema,
  partyTierSchema,
  partyTypeSchema,
  specialismSchema,
} from './party-catalogue.js';

/**
 * Tenancy contracts (spec 01 §3, §4.2, §5.5): organisations, users, memberships,
 * project participants and project members. Money-free, personal-data-light.
 */

export * from './party-catalogue.js';

export const PARTICIPANT_STATUSES = ['invited', 'active', 'suspended', 'removed'] as const;
export const participantStatusSchema = z.enum(PARTICIPANT_STATUSES);
export type ParticipantStatus = z.infer<typeof participantStatusSchema>;

export const MEMBERSHIP_STATUSES = ['active', 'inactive'] as const;
export const membershipStatusSchema = z.enum(MEMBERSHIP_STATUSES);
export type MembershipStatus = z.infer<typeof membershipStatusSchema>;

export const MFA_STATUSES = ['not_enrolled', 'enrolled'] as const;
export const mfaStatusSchema = z.enum(MFA_STATUSES);
export type MfaStatus = z.infer<typeof mfaStatusSchema>;

export const LOCALES = ['en', 'ar'] as const;
export const localeSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof localeSchema>;

export const EMIRATES = [
  'abu_dhabi',
  'dubai',
  'sharjah',
  'ajman',
  'umm_al_quwain',
  'ras_al_khaimah',
  'fujairah',
] as const;
export const emirateSchema = z.enum(EMIRATES);
export type Emirate = z.infer<typeof emirateSchema>;

const idSchema = z.uuid();
const nonBlank = z.string().trim().min(1);
const isoDate = z.iso.date();
const timestampSchema = z.iso.datetime({ offset: true });

/**
 * A role key names a role template. The catalogue arrives with the roles slice.
 * Accepts `site_engineer` and `pm2`; rejects `Site-Engineer` and `2pm`.
 * Tester: https://regex101.com/?regex=%5E%5Ba-z%5D%5Ba-z0-9_%5D*%24&flavor=javascript&testString=site_engineer%0Apm2%0ASite-Engineer%0A2pm
 */
export const roleKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'Use lower-case letters, digits and underscores.');

/** Bound on each list: conditions are evaluated on every request, so they stay small. */
export const ABAC_LIST_MAX = 64;

const abacListOrAll = <T extends z.ZodType>(item: T) =>
  z.union([z.literal('all'), z.array(item).min(1).max(ABAC_LIST_MAX)]);

/**
 * The stored conditions of a role (spec 01 §3.2): disciplines (A3) and locations (A4), each
 * `"all"` or a list. Locations are location node ids, because a node's path changes when it is
 * moved or renamed. An empty list is refused: it would read as no restriction.
 */
export const abacConditionsSchema = z.strictObject({
  disciplines: abacListOrAll(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/)).optional(),
  locations: abacListOrAll(z.uuid()).optional(),
});
export type AbacConditions = z.infer<typeof abacConditionsSchema>;

const envelopeShape = {
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** Optimistic-concurrency counter (R-5). */
  version: z.number().int().min(1),
  deletedAt: timestampSchema.nullable(),
};

// --- Organisation -----------------------------------------------------------

/** The editable fields without defaults, shared by create (defaults added) and update (all optional). */
const organisationFieldShape = {
  legalNameEn: nonBlank,
  legalNameAr: nonBlank.nullable(),
  tradeLicenceNo: nonBlank.nullable(),
  licenceExpiry: isoDate.nullable(),
  emirate: emirateSchema.nullable(),
  trn: nonBlank.nullable(),
  partyTypes: z.array(partyTypeSchema).min(1),
  parentOrgId: idSchema.nullable(),
};

/** Create: an omitted nullable field starts as null. */
export const organisationInputShape = {
  legalNameEn: organisationFieldShape.legalNameEn,
  legalNameAr: organisationFieldShape.legalNameAr.default(null),
  tradeLicenceNo: organisationFieldShape.tradeLicenceNo.default(null),
  licenceExpiry: organisationFieldShape.licenceExpiry.default(null),
  emirate: organisationFieldShape.emirate.default(null),
  trn: organisationFieldShape.trn.default(null),
  partyTypes: organisationFieldShape.partyTypes,
  parentOrgId: organisationFieldShape.parentOrgId.default(null),
};

export const createOrganisationSchema = z.object(organisationInputShape).strict();
export type CreateOrganisationInput = z.input<typeof createOrganisationSchema>;

/**
 * PATCH semantics: an omitted field stays unchanged and an explicit `null`
 * clears a nullable field. `expectedVersion` is the version the caller read (R-5).
 */
export const updateOrganisationSchema = z
  .object({
    legalNameEn: organisationFieldShape.legalNameEn.optional(),
    legalNameAr: organisationFieldShape.legalNameAr.optional(),
    tradeLicenceNo: organisationFieldShape.tradeLicenceNo.optional(),
    licenceExpiry: organisationFieldShape.licenceExpiry.optional(),
    emirate: organisationFieldShape.emirate.optional(),
    trn: organisationFieldShape.trn.optional(),
    partyTypes: organisationFieldShape.partyTypes.optional(),
    parentOrgId: organisationFieldShape.parentOrgId.optional(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();
export type UpdateOrganisationInput = z.input<typeof updateOrganisationSchema>;

export const organisationSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  ...organisationInputShape,
  ...envelopeShape,
});
export type Organisation = z.infer<typeof organisationSchema>;

// --- User and membership ----------------------------------------------------

export const createUserSchema = z
  .object({
    displayName: nonBlank,
    locale: localeSchema.default('en'),
    mobile: nonBlank.nullable().default(null),
  })
  .strict();
export type CreateUserInput = z.input<typeof createUserSchema>;

/**
 * A login identity on its own, for the sign-in tenant lookup. Stored lower-case
 * so the global login index matches it. Never accepted from a request body to
 * create or link a user: an identity is linked only by its holder, through an
 * invitation (see `acceptInvitation` in the tenancy module).
 */
export const linkIdentitySchema = z
  .object({ identityId: idSchema.transform((value) => value.toLowerCase()) })
  .strict();

/**
 * The invitation token: the tenant id (so the redeemer's transaction can be
 * scoped before any row is readable), a dot, and 32 random bytes as base64url.
 * Only the SHA-256 of the secret part is stored.
 */
export const INVITATION_TOKEN_PATTERN = /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/;
export const invitationTokenSchema = z
  .string()
  .regex(INVITATION_TOKEN_PATTERN, 'Invalid invitation token');

const EMAIL_MAX_LENGTH = 254;

/** Who is invited: the organisation they act for, and the address the sign-in must prove. */
export const inviteUserSchema = z.strictObject({
  organisationId: z.uuid(),
  address: z.string().trim().max(EMAIL_MAX_LENGTH).pipe(z.email()),
});

export const userSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  identityId: z.string().nullable(),
  displayName: z.string(),
  locale: localeSchema,
  mobile: z.string().nullable(),
  mfaStatus: mfaStatusSchema,
  ...envelopeShape,
});
export type User = z.infer<typeof userSchema>;

export const createMembershipSchema = z
  .object({
    userId: idSchema,
    organisationId: idSchema,
    jobTitle: nonBlank.nullable().default(null),
  })
  .strict();
export type CreateMembershipInput = z.input<typeof createMembershipSchema>;

export const membershipSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  userId: idSchema,
  organisationId: idSchema,
  jobTitle: z.string().nullable(),
  status: membershipStatusSchema,
  ...envelopeShape,
});
export type Membership = z.infer<typeof membershipSchema>;

// --- Participant ------------------------------------------------------------

const APPOINTMENT_REFUSALS = {
  ACCESS_MODE_NOT_ALLOWED: {
    field: 'accessMode',
    message: 'This party type cannot have this access mode.',
  },
  SPECIALISM_NOT_ALLOWED: {
    field: 'specialism',
    message: 'This party type does not take this specialism.',
  },
  AUTHORITY_KIND_NOT_ALLOWED: {
    field: 'authorityKind',
    message: 'Only an authority takes an authority kind.',
  },
} as const;

/** A company's code on a project, printed in document numbers. */
export const shortCodeSchema = z.string().regex(/^[A-Z0-9]{2,6}$/);

export const inviteParticipantSchema = z
  .object({
    projectId: idSchema,
    organisationId: idSchema,
    partyType: partyTypeSchema,
    /** Omitted: the catalogue default of the type (R1). Must be a mode the type allows. */
    accessMode: accessModeSchema.optional(),
    /** `design_subconsultant`, `nominated_subcontractor` and `domestic_subcontractor` only. */
    specialism: specialismSchema.nullable().default(null),
    /** `authority` only. */
    authorityKind: authorityKindSchema.nullable().default(null),
    contractReference: nonBlank.nullable().default(null),
    /** Omitted: proposed from the organisation's name. */
    shortCode: shortCodeSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const problem = checkPartyAppointment({
      partyType: value.partyType,
      accessMode: value.accessMode ?? PARTY_TYPE_CATALOGUE[value.partyType].defaultAccessMode,
      specialism: value.specialism,
      authorityKind: value.authorityKind,
    });
    if (problem === undefined) return;
    const refusal = APPOINTMENT_REFUSALS[problem];
    ctx.addIssue({ code: 'custom', path: [refusal.field], message: refusal.message });
  });
export type InviteParticipantInput = z.input<typeof inviteParticipantSchema>;

export const participantSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  projectId: idSchema,
  organisationId: idSchema,
  partyType: partyTypeSchema,
  /** Derived from `partyType`, never written (R-55). */
  partyClass: partyClassSchema,
  /** Derived from `partyType`, never written (spec 01 §3.7). */
  tier: partyTierSchema,
  accessMode: accessModeSchema,
  specialism: specialismSchema.nullable(),
  authorityKind: authorityKindSchema.nullable(),
  status: participantStatusSchema,
  invitedBy: idSchema.nullable(),
  contractReference: z.string().nullable(),
  shortCode: shortCodeSchema,
  ...envelopeShape,
});
export type Participant = z.infer<typeof participantSchema>;

/** Spec 01 §5.5: invite -> accept -> suspend, and remove from any live state. */
export const PARTICIPANT_TRANSITIONS = {
  accept: { from: ['invited'], to: 'active' },
  suspend: { from: ['active'], to: 'suspended' },
  remove: { from: ['invited', 'active', 'suspended'], to: 'removed' },
} as const satisfies Record<
  string,
  { readonly from: readonly ParticipantStatus[]; readonly to: ParticipantStatus }
>;
export type ParticipantTransition = keyof typeof PARTICIPANT_TRANSITIONS;

// --- Project member and role assignment -------------------------------------

export const addProjectMemberSchema = z
  .object({ participantId: idSchema, userId: idSchema })
  .strict();
export type AddProjectMemberInput = z.input<typeof addProjectMemberSchema>;

export const projectMemberSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  projectId: idSchema,
  userId: idSchema,
  participantId: idSchema,
  ...envelopeShape,
});
export type ProjectMember = z.infer<typeof projectMemberSchema>;

export const assignRoleSchema = z
  .object({
    projectMemberId: idSchema,
    roleKey: roleKeySchema,
    abacConditions: abacConditionsSchema.default({}),
  })
  .strict();
export type AssignRoleInput = z.input<typeof assignRoleSchema>;

export const roleAssignmentSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  projectMemberId: idSchema,
  roleKey: roleKeySchema,
  abacConditions: abacConditionsSchema,
  createdAt: timestampSchema,
  createdBy: idSchema.nullable(),
});
export type RoleAssignment = z.infer<typeof roleAssignmentSchema>;
