import { appointedRoleSchema } from '@pm/contracts';
import { COMPANY_ROLE_IDS } from '@pm/policy';
import { z } from 'zod';

export {
  appointCompanyRoleSchema,
  appointRoleRoute,
  removeRoleRoute,
  type AppointCompanyRole,
} from '@pm/contracts';

export const organisationIdParamSchema = z.uuid();
export const membershipIdParamSchema = z.uuid();
/** Only the appointed roles: an administrator or an auditor is never given or taken here. */
export const staffRoleSchema = appointedRoleSchema;
export type StaffRole = z.infer<typeof staffRoleSchema>;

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
