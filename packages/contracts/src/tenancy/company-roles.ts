/** The staff roles of a company's members, given by its administrator (RULINGS 29). */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { COMPANY_ROLE_KEYS, COMPANY_STAFF_ROLE_KEYS } from './register-values.js';

/** Only the staff roles: an administrator or an auditor is never appointed or removed here. */
export const staffRoleSchema = z.enum(COMPANY_STAFF_ROLE_KEYS);
export type StaffRole = z.infer<typeof staffRoleSchema>;

export const appointCompanyRoleSchema = z.strictObject({ roleKey: staffRoleSchema });
export type AppointCompanyRole = z.infer<typeof appointCompanyRoleSchema>;

export const staffedMemberSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  jobTitle: z.string().nullable(),
  status: z.string(),
  companyRoles: z.array(z.enum(COMPANY_ROLE_KEYS)),
  /** The concurrency token of the membership and its company roles: send it in `If-Match`. */
  rowVersion: z.number().int(),
});
export type CompanyMember = z.infer<typeof staffedMemberSchema>;

export const givableCompanyRolesSchema = z.object({ data: z.array(staffRoleSchema) });
export type GivableCompanyRoles = z.infer<typeof givableCompanyRolesSchema>;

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

export const appointRoleRoute = defineRoute({
  operationId: 'appointCompanyRole',
  method: 'post',
  path: '/v1/organisations/{organisationId}/members/{membershipId}/company-roles',
  summary: 'Give a member a staff role in the company (If-Match, Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The member with the role.', schema: staffedMemberSchema },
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
    200: { description: 'The member without the role.', schema: staffedMemberSchema },
    ...change,
  },
});

export const listGivableCompanyRolesRoute = defineRoute({
  operationId: 'listGivableCompanyRoles',
  method: 'get',
  path: '/v1/organisations/{organisationId}/company-roles',
  summary: "The staff roles that work in a company of this company's type.",
  tags,
  responses: {
    200: { description: 'The roles, which may be none.', schema: givableCompanyRolesSchema },
    401: problem('Authentication is required.'),
    403: problem('The company is suspended.'),
    404: problem('Not your company, or not yours to administer.'),
  },
});
