import { z } from 'zod';

export {
  appointCompanyRoleSchema,
  appointRoleRoute,
  listGivableCompanyRolesRoute,
  removeRoleRoute,
  companyStaffRoleSchema,
  type AppointCompanyRole,
  type CompanyMember,
  type GivableCompanyRoles,
  type CompanyStaffRole,
} from '@pm/contracts';

export const organisationIdParamSchema = z.uuid();
export const membershipIdParamSchema = z.uuid();
