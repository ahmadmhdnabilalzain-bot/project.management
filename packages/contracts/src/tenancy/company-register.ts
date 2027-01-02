/** The register of companies, and who may sign in for each (P-INSTALL). Company routes. */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { createOrganisationSchema, inviteUserSchema } from './index.js';
import { PARTY_TYPES } from './party-catalogue.js';
import { COMPANY_ROLE_KEYS, EMIRATES } from './register-values.js';

export const MAX_COMPANY_LIST_LIMIT = 100;
export const DEFAULT_COMPANY_LIST_LIMIT = 50;
const DISPLAY_NAME_MAX_LENGTH = 200;

/** Lower case, as the database returns ids: the lock of a company is keyed on this text. */
export const companyIdParamSchema = z.uuid().toLowerCase();
export const membershipIdParamSchema = z.uuid().toLowerCase();
export const invitationIdParamSchema = z.uuid().toLowerCase();

export const listCompaniesQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_COMPANY_LIST_LIMIT)
    .default(DEFAULT_COMPANY_LIST_LIMIT),
  cursor: z.string().min(1).max(2048).optional(),
});
export type ListQuery = z.infer<typeof listCompaniesQuerySchema>;

/** A company is added on its own; a parent company is not part of set-up. */
export const createCompanySchema = createOrganisationSchema.omit({ parentOrgId: true });
export type CreateCompany = z.infer<typeof createCompanySchema>;

/**
 * The one company role an invitation may carry. An administrator of the installation and its
 * auditor are appointed by no route.
 */
export const invitedRoleSchema = z.literal('organisation_admin');

export const inviteMemberSchema = z.strictObject({
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
  email: inviteUserSchema.shape.address,
  companyRole: invitedRoleSchema.optional(),
});
export type InviteMember = z.infer<typeof inviteMemberSchema>;

/** The address is not stored, so a new link is asked for with it. It may have been corrected. */
export const renewInvitationSchema = z.strictObject({ email: inviteUserSchema.shape.address });
export type RenewInvitation = z.infer<typeof renewInvitationSchema>;

export const companySchema = z.object({
  id: z.uuid(),
  legalNameEn: z.string(),
  legalNameAr: z.string().nullable(),
  tradeLicenceNo: z.string().nullable(),
  licenceExpiry: z.string().nullable(),
  emirate: z.enum(EMIRATES).nullable(),
  trn: z.string().nullable(),
  partyTypes: z.array(z.enum(PARTY_TYPES)),
  isHost: z.boolean(),
  /** A company that is on record only has no login, and nobody in it is invited. */
  canSignIn: z.boolean(),
});
export type Company = z.infer<typeof companySchema>;

const page = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });

export const companyListSchema = z.object({ data: z.array(companySchema), page });
export type CompanyList = z.infer<typeof companyListSchema>;

export const invitationSchema = z.object({
  invitationId: z.uuid(),
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  companyRoles: z.array(z.enum(COMPANY_ROLE_KEYS)),
  createdAt: z.string(),
  expiresAt: z.string(),
  expired: z.boolean(),
});
export type OpenInvitation = z.infer<typeof invitationSchema>;

export const invitationListSchema = z.object({ data: z.array(invitationSchema), page });
export type InvitationList = z.infer<typeof invitationListSchema>;

export const issuedInvitationSchema = z.object({
  invitationId: z.uuid(),
  membershipId: z.uuid(),
  expiresAt: z.string(),
  /**
   * The invitation link, to pass on by a private channel. It is in this answer only: a repeat of
   * the same request answers without it, and a lost link is replaced by a renewal.
   */
  link: z.string().optional(),
});
export type IssuedInvitationAnswer = z.infer<typeof issuedInvitationSchema>;

export const memberSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  jobTitle: z.string().nullable(),
  status: z.string(),
  /** The concurrency token of the membership and its company roles: send it in `If-Match`. */
  rowVersion: z.number().int(),
  companyRoles: z.array(z.enum(COMPANY_ROLE_KEYS)),
  signedIn: z.boolean(),
});
export type Member = z.infer<typeof memberSchema>;

export const memberListSchema = z.object({ data: z.array(memberSchema), page });
export type MemberList = z.infer<typeof memberListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['companies'] as const;
const common = {
  401: problem('Authentication is required.'),
  403: problem('Not yours to do, or the company is suspended.'),
  404: problem('No such company, invitation or member that you may see.'),
};
const COMPANY = '/v1/companies/{companyId}';

export const listCompaniesRoute = defineRoute({
  operationId: 'listCompanies',
  method: 'get',
  path: '/v1/companies',
  summary: 'The companies on record: all for the host administrator, otherwise your own.',
  tags,
  responses: {
    200: { description: 'One page.', schema: companyListSchema },
    400: problem('Invalid query or cursor.'),
    ...common,
  },
});

export const createCompanyRoute = defineRoute({
  operationId: 'createCompany',
  method: 'post',
  path: '/v1/companies',
  summary: 'Put a company on record (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The company.', schema: companySchema },
    400: problem('The request is invalid.'),
    409: problem('A company with this trade licence in this emirate exists.'),
    ...common,
  },
});

const issue = {
  201: { description: 'The invitation, with its link once.', schema: issuedInvitationSchema },
  400: problem('The request is invalid.'),
  422: problem('The company is on record only and has no login (RECORD_ONLY_PARTICIPANT).'),
  429: problem('Too many invitations in the last hour; see Retry-After.'),
  ...common,
};

export const inviteMemberRoute = defineRoute({
  operationId: 'inviteCompanyMember',
  method: 'post',
  path: `${COMPANY}/invitations`,
  summary: 'Invite a new person into a company (Idempotency-Key).',
  tags,
  responses: issue,
});

export const listInvitationsRoute = defineRoute({
  operationId: 'listCompanyInvitations',
  method: 'get',
  path: `${COMPANY}/invitations`,
  summary: 'The invitations of a company that nobody has accepted or withdrawn.',
  tags,
  responses: {
    200: { description: 'One page.', schema: invitationListSchema },
    400: problem('Invalid query or cursor.'),
    ...common,
  },
});

export const renewInvitationRoute = defineRoute({
  operationId: 'renewCompanyInvitation',
  method: 'post',
  path: `${COMPANY}/invitations/{invitationId}/renewal`,
  summary: 'Issue a new link, which ends the earlier one (Idempotency-Key).',
  tags,
  responses: issue,
});

export const withdrawInvitationRoute = defineRoute({
  operationId: 'withdrawCompanyInvitation',
  method: 'delete',
  path: `${COMPANY}/invitations/{invitationId}`,
  summary: 'Withdraw an invitation. A person who never signed in leaves the company with it.',
  tags,
  responses: {
    200: { description: 'Withdrawn.', schema: z.object({ invitationId: z.uuid() }) },
    ...common,
  },
});

export const listCompanyMembersRoute = defineRoute({
  operationId: 'listMembersOfCompany',
  method: 'get',
  path: `${COMPANY}/members`,
  summary: 'The members of a company.',
  tags,
  responses: {
    200: { description: 'One page.', schema: memberListSchema },
    400: problem('Invalid query or cursor.'),
    ...common,
  },
});

export const removeMemberRoute = defineRoute({
  operationId: 'removeCompanyMember',
  method: 'delete',
  path: `${COMPANY}/members/{membershipId}`,
  summary: 'Take a member out of a company. Never yourself, never its last administrator.',
  tags,
  responses: {
    200: { description: 'Removed.', schema: z.object({ membershipId: z.uuid() }) },
    409: problem('The last administrator of the company cannot be removed.'),
    ...common,
  },
});

/*
 * The reset of a lost second factor (`pm-mfa`): an administrator asks, the worker does it at the
 * identity provider, and the person sets up a new one at their next confirmation.
 */
export const SECOND_FACTOR_RESET_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;

export const secondFactorResetSchema = z.object({
  resetId: z.uuid(),
  status: z.enum(SECOND_FACTOR_RESET_STATUSES),
  requestedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  /** Why it failed, for whoever runs the installation; `null` unless it failed. */
  failureCode: z.string().max(64).nullable(),
  /** The factor is gone at the provider, which a failed reset may have done before it failed. */
  factorRemoved: z.boolean(),
});
export type SecondFactorReset = z.infer<typeof secondFactorResetSchema>;

const SECOND_FACTOR = `${COMPANY}/members/{membershipId}/second-factor-reset`;

export const requestSecondFactorResetRoute = defineRoute({
  operationId: 'requestSecondFactorReset',
  method: 'post',
  path: SECOND_FACTOR,
  summary:
    "Reset a member's lost second factor. Never your own. Needs a fresh sign-in with your own second factor.",
  tags,
  responses: {
    202: { description: 'Accepted; the worker does it.', schema: z.object({ resetId: z.uuid() }) },
    409: problem('The person has never signed in, or this installation cannot reset factors.'),
    ...common,
  },
});

export const getSecondFactorResetRoute = defineRoute({
  operationId: 'getSecondFactorReset',
  method: 'get',
  path: SECOND_FACTOR,
  summary: "The latest reset of a member's second factor, if any.",
  tags,
  responses: {
    200: {
      description: 'The latest one, or none.',
      schema: z.object({ reset: secondFactorResetSchema.nullable() }),
    },
    ...common,
  },
});

export const COMPANY_PEOPLE_ROUTES = [
  listCompaniesRoute,
  createCompanyRoute,
  inviteMemberRoute,
  listInvitationsRoute,
  renewInvitationRoute,
  withdrawInvitationRoute,
  listCompanyMembersRoute,
  removeMemberRoute,
  requestSecondFactorResetRoute,
  getSecondFactorResetRoute,
] as const;
