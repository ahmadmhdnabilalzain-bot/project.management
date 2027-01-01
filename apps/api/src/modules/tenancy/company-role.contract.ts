import { z } from 'zod';

export {
  appointCompanyRoleSchema,
  appointRoleRoute,
  listGivableCompanyRolesRoute,
  removeRoleRoute,
  staffRoleSchema,
  type AppointCompanyRole,
  type CompanyMember,
  type GivableCompanyRoles,
  type StaffRole,
} from '@pm/contracts';

export const organisationIdParamSchema = z.uuid();
export const membershipIdParamSchema = z.uuid();
