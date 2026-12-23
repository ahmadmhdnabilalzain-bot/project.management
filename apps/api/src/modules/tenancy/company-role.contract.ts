import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { COMPANY_ROLE_IDS, COMPANY_STAFF_ROLE_IDS } from '@pm/policy';
import { z } from 'zod';

export const MAX_MEMBER_LIST_LIMIT = 100;
export const DEFAULT_MEMBER_LIST_LIMIT = 50;

export const organisationIdParamSchema = z.uuid();
export const membershipIdParamSchema = z.uuid();
/** Only the staff roles: an administrator or an auditor is never appointed or removed here. */
export const staffRoleSchema = z.enum(COMPANY_STAFF_ROLE_IDS);
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const appointCompanyRoleSchema = z.strictObject({ roleKey: staffRoleSchema });
export type AppointCompanyRole = z.infer<typeof appointCompanyRoleSchema>;

export const listMembersQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MEMBER_LIST_LIMIT)
    .default(DEFAULT_MEMBER_LIST_LIMIT),
  cursor: z.string().min(1).max(2048).optional(),
});
export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;

export const companyMemberSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  jobTitle: z.string().nullable(),
  status: z.string(),
  companyRoles: z.array(z.enum(COMPANY_ROLE_IDS)),
  /** The concurrency token of the membership and its company roles: send it in `If-Match`. */
  rowVersion: z.number().int(),
});
export type CompanyMember = z.infer<typeof companyMemberSchema>;

export const companyMemberListSchema = z.object({
  data: z.array(companyMemberSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type CompanyMemberList = z.infer<typeof companyMemberListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['company-members'] as const;
const common = {
  401: problem('Authentication is required.'),
  403: problem(
    'The company is suspended and may only read or take a role away, or the member is the caller.',
  ),
  404: problem('Not your company, no such member, or not yours to administer.'),
};
const change = {
  400: problem('The request is invalid.'),
  409: problem('The member changed since it was read.'),
  428: problem('If-Match is missing.'),
  ...common,
};

export const listMembersRoute = defineRoute({
  operationId: 'listCompanyMembers',
  method: 'get',
  path: '/v1/organisations/{organisationId}/members',
  summary: 'The members of your own company and their company roles.',
  tags,
  responses: {
    200: { description: 'One page.', schema: companyMemberListSchema },
    400: problem('Invalid query or cursor.'),
    ...common,
  },
});

export const appointRoleRoute = defineRoute({
  operationId: 'appointCompanyRole',
  method: 'post',
  path: '/v1/organisations/{organisationId}/members/{membershipId}/company-roles',
  summary: 'Give a member a staff role in the company (If-Match, Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The member with the role.', schema: companyMemberSchema },
    422: problem('The role does not fit the company, or the member is not active.'),
    ...change,
  },
});

export const removeRoleRoute = defineRoute({
  operationId: 'removeCompanyRole',
  method: 'delete',
  path: '/v1/organisations/{organisationId}/members/{membershipId}/company-roles/{roleKey}',
  summary: 'Take a staff role from a member (If-Match).',
  tags,
  responses: {
    200: { description: 'The member without the role.', schema: companyMemberSchema },
    ...change,
  },
});
