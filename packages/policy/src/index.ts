export { decide } from './decide.js';
export { disciplineKey, distinctDisciplines } from './discipline.js';
export { isMoneyRole } from './money-roles.js';
export { roleConditions } from './role-conditions-of.js';
export { heldPermissions } from './held-permissions.js';
export {
  COMPANY_ONLY_ROLE_IDS,
  COMPANY_APPOINTED_ROLE_IDS,
  COMPANY_PAYROLL_ROLE_IDS,
  COMPANY_FINANCE_ROLE_IDS,
  COMPANY_ROLE_IDS,
  COMPANY_STAFF_ROLE_IDS,
  companyPrincipals,
  companyRoleFitsParty,
  isCompanyOnlyRole,
  companyRolesFor,
  decideCompany,
  heldCompanyPermissions,
  HOST_ONLY_COMPANY_ROLES,
  type CompanyAppointedRoleId,
  type CompanyFinanceRoleId,
  type CompanyPayrollRoleId,
  type CompanyRoleId,
  type CompanyStaffRoleId,
  type CompanySeat,
} from './company-roles.js';
export { TYPES_WITHOUT_DIMENSIONS, type DimensionlessType } from './dimensionless.js';
export {
  decideOwnData,
  OWN_DATA_PERMISSIONS,
  type OwnDataInput,
  type OwnDataPermission,
} from './decide-own-data.js';
export {
  decideReference,
  REFERENCE_PERMISSIONS,
  type ReferenceInput,
  type ReferencePermission,
} from './decide-reference.js';
export {
  BASELINE_PERMISSIONS,
  PARTY_CEILING_RESOURCES,
  PARTY_CLASS_IDS,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  SEPARATION_OF_DUTIES_PERMISSIONS,
  type PartyClassId,
  type Permission,
} from './generated/catalogue.js';
export { ROLE_GRANTS, ROLE_IDS, type RoleId } from './generated/role-grants.js';
export {
  ReasonCode,
  type AssignmentScope,
  type DecideInput,
  type DecideOptions,
  type Decision,
  type PartyType,
  type Principal,
  type ResourceContext,
  type RoleAssignment,
  type Sensitivity,
  type WorkflowContext,
} from './model.js';
export {
  PARTY_TYPE_CLASSES,
  PARTY_TYPE_NARROWING,
  type PartyTypeNarrowing,
} from './party-narrowing.js';
export { requiresParentWriteAction } from './parent-rule.js';
export { validateAssignment } from './validate.js';
export { roleFitsParty } from './role-fits.js';
export type { AbacCode, PermissionCondition, RoleDefinition, RoleParty } from './types.js';
export {
  isExemptFromStageGate,
  isStageGated,
  PROJECT_STAGES,
  type ProjectStage,
  type StageFamily,
  stageAllows,
} from './stage-gate.js';
export {
  CHAT_CLIENT_PARTY_TYPES,
  CHAT_CONSULTANT_PARTY_TYPES,
  CHAT_PARTY_NOT_REACHABLE,
  canStartConversation,
  chatSideOf,
  type ChatParty,
  type ChatSide,
  type ChatStartDecision,
} from './chat-reach.js';
