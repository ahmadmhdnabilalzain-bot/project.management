import { z } from 'zod';

/**
 * Tenancy contracts (spec 01 §3, §4.2, §5.5): organisations, users, memberships,
 * project participants and project members. Money-free, personal-data-light.
 */

export const PARTY_TYPES = [
  'developer',
  'consultant',
  'contractor',
  'subcontractor',
  'supplier',
] as const;
export const partyTypeSchema = z.enum(PARTY_TYPES);
export type PartyType = z.infer<typeof partyTypeSchema>;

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

/** Bounds on `abacConditions`: they are evaluated on every request, so they stay small. */
export const ABAC_CONDITIONS_MAX_KEYS = 32;
export const ABAC_CONDITIONS_MAX_BYTES = 4096;

/**
 * ABAC conditions (spec 01 §3.2): a JSON object whose codes (A1 to A8) the
 * policy service interprets. At most 32 keys and 4 KiB serialised (UTF-8).
 */
export const abacConditionsSchema = z
  .record(z.string(), z.json())
  .refine((conditions) => Object.keys(conditions).length <= ABAC_CONDITIONS_MAX_KEYS, {
    error: `Use at most ${String(ABAC_CONDITIONS_MAX_KEYS)} conditions.`,
  })
  .refine(
    (conditions) =>
      new TextEncoder().encode(JSON.stringify(conditions)).length <= ABAC_CONDITIONS_MAX_BYTES,
    { error: `Conditions must serialise to at most ${String(ABAC_CONDITIONS_MAX_BYTES)} bytes.` },
  );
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

export const inviteParticipantSchema = z
  .object({
    projectId: idSchema,
    organisationId: idSchema,
    partyType: partyTypeSchema,
    contractReference: nonBlank.nullable().default(null),
  })
  .strict();
export type InviteParticipantInput = z.input<typeof inviteParticipantSchema>;

export const participantSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  projectId: idSchema,
  organisationId: idSchema,
  partyType: partyTypeSchema,
  status: participantStatusSchema,
  invitedBy: idSchema.nullable(),
  contractReference: z.string().nullable(),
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
